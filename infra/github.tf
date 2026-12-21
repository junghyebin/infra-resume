# ---------- GitHub Actions를 믿을 수 있는 신원 제공자로 등록 ----------
resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

# ---------- 신뢰 정책: 내 저장소의 main 브랜치만 ----------
data "aws_iam_policy_document" "github_assume" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["repo:junghyebin@86462987/infra-resume@1439455238:ref:refs/heads/main"]
    }
  }
}

# ---------- S15 프론트 배포 역할 ----------
resource "aws_iam_role" "github_frontend" {
  name               = "infra-resume-github-frontend-deploy"
  assume_role_policy = data.aws_iam_policy_document.github_assume.json
}

resource "aws_iam_role_policy" "github_frontend" {
  name = "frontend-deploy"
  role = aws_iam_role.github_frontend.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = aws_s3_bucket.site.arn
      },
      {
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.site.arn}/*"
      },
      {
        Effect   = "Allow"
        Action   = ["cloudfront:CreateInvalidation"]
        Resource = aws_cloudfront_distribution.site.arn
      }
    ]
  })
}

# ---------- S14 백엔드 배포 역할 ----------
resource "aws_iam_role" "github_backend" {
  name               = "infra-resume-github-backend-deploy"
  assume_role_policy = data.aws_iam_policy_document.github_assume.json
}

resource "aws_iam_role_policy" "github_backend" {
  name = "backend-deploy"
  role = aws_iam_role.github_backend.id

  policy = jsonencode({
    Version = "2012-10-17"
    # 코드 교체와 상태 확인만 (설정·권한 변경은 Terraform). wait는 function-updated-v2(GetFunction) 사용
    Statement = [{
      Effect = "Allow"
      Action = [
        "lambda:UpdateFunctionCode",
        "lambda:GetFunction",
      ]
      Resource = [
        aws_lambda_function.counter.arn,
        aws_lambda_function.settings_get.arn,
        aws_lambda_function.settings_put.arn,
        aws_lambda_function.content_get_admin.arn,
        aws_lambda_function.content_put.arn,
        aws_lambda_function.uploads_presign.arn,
        aws_lambda_function.logs_get.arn,
        aws_lambda_function.logs_put.arn,
        aws_lambda_function.logs_publish.arn,
      ]
    }]
  })
}

output "github_frontend_role_arn" {
  value = aws_iam_role.github_frontend.arn
}

output "github_backend_role_arn" {
  value = aws_iam_role.github_backend.arn
}