"""S3의 content/projects.json·content/details/lab.json 에서 "홈랩" 문구만 새 이름으로 바꾸기 (2026-12 이름 변경).

실행 방법 (저장소 맨 위 폴더에서, AWS 자격 증명이 잡힌 터미널):
    python infra/scripts/rename_lab.py           # 바뀔 문장만 보여 줌 (아무것도 안 올림)
    python infra/scripts/rename_lab.py --apply   # 검증 후 두 파일만 올리고 CloudFront 캐시 무효화

- S3에 지금 있는 파일을 받아 아래 문장만 정확히 바꿈 → 관리자 화면에서 고친 다른 내용은 그대로
- 주소·id(lab, /lab/, #projects/lab)와 수치는 건드리지 않음
- 올릴 때 받은 ETag로 조건부 쓰기(IfMatch) → 그 사이 관리자 화면에서 저장했으면 실패하고 중단
- 바꾼 뒤에도 "홈랩"이 남아 있으면 위치를 알려 줌 (자동으로 바꾸지 않음)
- 필요한 권한: 사이트 버킷 content/* GetObject·PutObject, cloudfront:CreateInvalidation
"""
import argparse
import difflib
import json
import sys
import uuid
from pathlib import Path

import boto3
from botocore.exceptions import ClientError

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
import content_common as cc  # noqa: E402

BUCKET = "infra-resume-junghyebin"
DISTRIBUTION_ID = "E36YDREJ4VN24"
REGION = "ap-northeast-2"
FILES = ("projects", "details-lab")

# 긴 문장부터 (짧은 것이 먼저 바뀌어 긴 문장이 안 맞는 일 없게). 가운데 점은 U+00B7
REPLACE = (
    ("사내 IT 인프라 홈랩 구축 중", "사내 IT 인프라 구축·운영 진행 중"),
    ("터미널 화면은 홈랩에서", "터미널 화면은 VMware 가상 환경에서"),
    ("데모가 아니며, 홈랩은", "데모가 아니며, 이 가상 환경은"),
    ("VMware 홈랩", "VMware 가상 환경"),
    ("사내 IT 인프라 홈랩", "사내 IT 인프라 구축·운영"),
)


def fix(value):
    if isinstance(value, str):
        for old, new in REPLACE:
            value = value.replace(old, new)
        return value
    if isinstance(value, list):
        return [fix(v) for v in value]
    if isinstance(value, dict):
        return {k: fix(v) for k, v in value.items()}
    return value


def leftovers(value, path):
    if isinstance(value, str):
        if "홈랩" in value or "홈 랩" in value:
            yield path, value
    elif isinstance(value, list):
        for i, v in enumerate(value):
            yield from leftovers(v, f"{path}[{i}]")
    elif isinstance(value, dict):
        for k, v in value.items():
            yield from leftovers(v, f"{path}.{k}")


def read(s3, key):
    try:
        obj = s3.get_object(Bucket=BUCKET, Key=key)
    except ClientError as error:
        if error.response["Error"]["Code"] in ("NoSuchKey", "404", "AccessDenied", "403"):
            return None, None
        raise
    return json.loads(obj["Body"].read().decode("utf-8")), obj["ETag"]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true", help="검증 후 실제로 올리기")
    args = parser.parse_args()

    s3 = boto3.client("s3", region_name=REGION)
    skills, _ = read(s3, "content/skills.json")
    changes = []
    for name in FILES:
        key = cc.s3_key(name)
        data, etag = read(s3, key)
        if data is None:
            print(f"건너뜀  {key} 이 없어요 (seed_content.py 를 먼저 실행하면 새 이름으로 올라가요)")
            continue
        new = fix(data)
        before, after = cc.dumps(data).decode(), cc.dumps(new).decode()
        if before == after:
            print(f"그대로  {key} (바꿀 문장 없음)")
        else:
            print(f"\n--- {key}")
            for line in difflib.unified_diff(before.splitlines(), after.splitlines(), lineterm="", n=0):
                if not line.startswith(("---", "+++")):
                    print(line)
            changes.append((name, key, new, etag))
        for path, text in leftovers(new, name):
            print(f"[확인 필요] {key} {path} 에 '홈랩'이 남아 있어요: {text[:80]}")

    if not changes:
        print("\n올릴 것이 없어요.")
        return

    # 서버와 같은 규칙으로 검증
    projects = next((c[2] for c in changes if c[0] == "projects"), None) or read(s3, "content/projects.json")[0]
    for name, key, new, _ in changes:
        try:
            cc.validate(
                name, new,
                skill_keys=cc.skill_keys_of(skills) if skills else None,
                project_ids={p.get("id") for p in projects or []},
            )
        except cc.ValidationError as error:
            sys.exit(f"[검증 실패] {key} → {error}")

    if not args.apply:
        print("\n확인만 했어요. 올리려면 --apply 를 붙여 다시 실행하세요.")
        return

    paths = []
    for name, key, new, etag in changes:
        try:
            s3.put_object(
                Bucket=BUCKET, Key=key, Body=cc.dumps(new), IfMatch=etag,
                ContentType="application/json", CacheControl="no-cache",
            )
        except ClientError as error:
            if error.response["Error"]["Code"] in ("PreconditionFailed", "412", "ConditionalRequestConflict", "409"):
                sys.exit(f"[중단] {key} 가 그 사이 바뀌었어요. 다시 실행해 주세요.")
            raise
        print(f"올림   {key}")
        paths.append(f"/{key}")

    boto3.client("cloudfront").create_invalidation(
        DistributionId=DISTRIBUTION_ID,
        InvalidationBatch={"Paths": {"Quantity": len(paths), "Items": paths}, "CallerReference": f"rename-lab-{uuid.uuid4()}"},
    )
    print("캐시 무효화:", ", ".join(paths))


if __name__ == "__main__":
    main()
