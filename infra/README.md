AWS 인프라 코드 (Terraform)

## 역할 분담
| 무엇 | 누가 | 어떻게 |
|---|---|---|
| 인프라 설정·권한 (버킷, CloudFront, API, Lambda 설정·IAM 등) | Terraform | `terraform plan` → `apply` (직접 실행) |
| Lambda **코드** 9개 | GitHub Actions `.github/workflows/backend.yml` | `backend/**`·`tests/**` push → test → deploy → smoke |
| 사이트 파일 `frontend/` | GitHub Actions `.github/workflows/frontend.yml` | `frontend/**` push → S3 sync → HTML no-cache → 캐시 무효화 |
| 사이트 내용 `content/*.json`·사진 `uploads/` | 관리자 페이지 `/admin/` | Content API (처음 한 번만 `scripts/seed_content.py`) |

- `aws_lambda_function` 9개는 `lifecycle { ignore_changes = [filename, source_code_hash] }`
  - 좋은 점: apply가 CI로 배포한 최신 코드를 예전 로컬 zip으로 되돌리지 않음, 코드 배포에 terraform 권한이 필요 없음
  - 주의: `terraform apply`로는 코드가 바뀌지 않음 → 코드 변경은 push(backend.yml)로. 새 함수를 처음 만들 때만 로컬 zip이 올라감
- GitHub 백엔드 배포 역할(`infra-resume-github-backend-deploy`)은 9개 함수의 `lambda:UpdateFunctionCode`·`lambda:GetFunction`만
- Lambda zip 구성 (backend.yml과 `archive_file`이 같아야 함)
  - `infra-resume-visitor-counter`: `lambda_function.py`
  - `infra-resume-settings-get` / `-settings-put`: `settings_get.py` / `settings_put.py`
  - `infra-resume-content-get-admin` / `-content-put` / `-uploads-presign`: 각 파일 + 공용 `content_common.py`
  - `infra-resume-logs-get` / `-logs-put` / `-logs-publish`: 각 파일 + `logs_common.py` + `content_common.py` (`logs.tf`)
- 개발 기록 비공개 버킷 `infra-resume-logs-junghyebin` (`logs.tf`): 공개 접근 차단 4개·ACL 끔·SSE-S3·버전 관리(이전 버전 90일)·HTTPS만, CloudFront 연결 없음
