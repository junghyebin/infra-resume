"""frontend/data/*.json (projects, journey, skills, posts, profile, books) + data/details/*.json → S3 사이트 버킷 content/ 로 처음 한 번 옮기기.

실행 방법 (저장소 맨 위 폴더에서, AWS 자격 증명이 잡힌 터미널):
    python infra/scripts/seed_content.py            # 없는 파일만 올림 (이미 있으면 건너뜀)
    python infra/scripts/seed_content.py --dry-run  # 무엇을 올릴지 확인만
    python infra/scripts/seed_content.py --force    # 이미 있어도 덮어씀 (관리자가 고친 내용이 사라지니 주의)

- data/details/<id>.json 은 content/details/<id>.json 으로 (id는 projects.json에 있어야 함)
- 올리기 전에 Lambda와 같은 규칙(backend/content_common.py)으로 검증. 하나라도 실패하면 아무것도 올리지 않음
- Content-Type: application/json, Cache-Control: no-cache
- --force로 덮어쓴 파일은 CloudFront 캐시도 무효화
- 필요한 권한: s3:ListBucket·GetObject·PutObject (사이트 버킷), --force 시 cloudfront:CreateInvalidation
"""
import argparse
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
DATA_DIR = ROOT / "frontend" / "data"
# skills를 먼저 (projects의 tags가 skills 키를 참조)
ORDER = ("skills", "projects", "journey", "posts", "profile", "books")


def exists(s3, key):
    try:
        s3.head_object(Bucket=BUCKET, Key=key)
        return True
    except ClientError as error:
        if error.response["Error"]["Code"] in ("404", "NoSuchKey", "NotFound"):
            return False
        raise


def main():
    parser = argparse.ArgumentParser(description="frontend/data → s3://%s/content/" % BUCKET)
    parser.add_argument("--force", action="store_true", help="이미 있는 파일도 덮어쓰기")
    parser.add_argument("--dry-run", action="store_true", help="올리지 않고 확인만")
    args = parser.parse_args()

    # 1) 전부 읽고 검증 (하나라도 실패하면 중단)
    files = {}
    for name in ORDER:
        path = DATA_DIR / f"{name}.json"
        files[name] = json.loads(path.read_text(encoding="utf-8"))
    for path in sorted((DATA_DIR / "details").glob("*.json")):
        files[f"details-{path.stem}"] = json.loads(path.read_text(encoding="utf-8"))
    names = list(files)
    project_ids = {p.get("id") for p in files["projects"]}
    for name in names:
        try:
            cc.validate(
                name,
                files[name],
                skill_keys=cc.skill_keys_of(files["skills"]),
                used_tags=cc.tags_of(files["projects"]),
                project_ids=project_ids,
            )
        except cc.ValidationError as error:
            sys.exit(f"[검증 실패] {cc.s3_key(name)} → {error}")
        body = cc.dumps(files[name])
        if len(body) > cc.MAX_BYTES:
            sys.exit(f"[검증 실패] {cc.s3_key(name)} 이 500KB를 넘습니다")
    print("검증 통과:", ", ".join(names))

    # 2) 올리기
    s3 = boto3.client("s3", region_name=REGION)
    overwritten = []
    for name in names:
        key = cc.s3_key(name)
        already = exists(s3, key)
        if already and not args.force:
            print(f"건너뜀  {key} (이미 있음, 덮어쓰려면 --force)")
            continue
        action = "덮어씀" if already else "올림  "
        if args.dry_run:
            print(f"[dry-run] {action} {key}")
            continue
        s3.put_object(
            Bucket=BUCKET,
            Key=key,
            Body=cc.dumps(files[name]),
            ContentType="application/json",
            CacheControl="no-cache",
        )
        print(f"{action} {key}")
        if already:
            overwritten.append(f"/{key}")

    # 3) 덮어쓴 파일은 캐시 무효화
    if overwritten:
        boto3.client("cloudfront").create_invalidation(
            DistributionId=DISTRIBUTION_ID,
            InvalidationBatch={
                "Paths": {"Quantity": len(overwritten), "Items": overwritten},
                "CallerReference": f"seed-{uuid.uuid4()}",
            },
        )
        print("캐시 무효화:", ", ".join(overwritten))


if __name__ == "__main__":
    main()
