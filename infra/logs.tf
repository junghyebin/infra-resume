# =========================================================
# 개발 기록(devlog): 프로젝트별 글. 관리자는 /log/ 페이지에서 로그인 후 바로 작성
# - 원본(초안 포함) = 비공개 버킷 logs/<projectId>.json  (CloudFront 연결 없음, 공개 접근 전부 차단)
# - 공개본          = 사이트 버킷 content/logs/<projectId>.json  (published 글만, 서버가 원본에서 다시 만듦)
# - API(모두 JWT): GET·PUT /logs/{projectId}, POST /logs/{projectId}/publish
# plan 기대: 새 리소스 create + 기존 stage·Cognito 클라이언트·GitHub 역할 in-place update, destroy 0
# =========================================================

locals {
  logs_bucket = "infra-resume-logs-junghyebin"
}

# ---------- 비공개 버킷 ----------
resource "aws_s3_bucket" "logs" {
  bucket = local.logs_bucket
}

resource "aws_s3_bucket_public_access_block" "logs" {
  bucket                  = aws_s3_bucket.logs.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "logs" {
  bucket = aws_s3_bucket.logs.id
  rule {
    object_ownership = "BucketOwnerEnforced" # ACL 사용 안 함
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "logs" {
  bucket = aws_s3_bucket.logs.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_versioning" "logs" {
  bucket = aws_s3_bucket.logs.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "logs" {
  bucket = aws_s3_bucket.logs.id

  rule {
    id     = "expire-old-versions"
    status = "Enabled"
    filter {}

    noncurrent_version_expiration {
      noncurrent_days = 90
    }
    expiration {
      expired_object_delete_marker = true
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }

  depends_on = [aws_s3_bucket_versioning.logs]
}

# HTTPS가 아닌 요청은 모두 거부
resource "aws_s3_bucket_policy" "logs" {
  bucket = aws_s3_bucket.logs.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "DenyInsecureTransport"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.logs.arn, "${aws_s3_bucket.logs.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })

  depends_on = [aws_s3_bucket_public_access_block.logs]
}

# ---------- 코드 압축 (각 Lambda + 공통 모듈 2개) ----------
data "archive_file" "logs" {
  for_each    = toset(["logs_get", "logs_put", "logs_publish"])
  type        = "zip"
  output_path = "${path.module}/build/${each.key}.zip"

  source {
    content  = file("${path.module}/../backend/${each.key}.py")
    filename = "${each.key}.py"
  }
  source {
    content  = file("${path.module}/../backend/logs_common.py")
    filename = "logs_common.py"
  }
  source {
    content  = file("${path.module}/../backend/content_common.py")
    filename = "content_common.py"
  }
}

# ---------- 로그 그룹 (쓰기 30일, 읽기 7일) ----------
resource "aws_cloudwatch_log_group" "logs_get" {
  name              = "/aws/lambda/infra-resume-logs-get"
  retention_in_days = 7
}

resource "aws_cloudwatch_log_group" "logs_put" {
  name              = "/aws/lambda/infra-resume-logs-put"
  retention_in_days = 30
}

resource "aws_cloudwatch_log_group" "logs_publish" {
  name              = "/aws/lambda/infra-resume-logs-publish"
  retention_in_days = 30
}

# ---------- 역할: 읽기 (비공개 logs/* GetObject 만) ----------
resource "aws_iam_role" "logs_get" {
  name               = "infra-resume-logs-get-role"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy" "logs_get" {
  name = "logs-read"
  role = aws_iam_role.logs_get.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "s3:GetObject"
        Resource = "${aws_s3_bucket.logs.arn}/logs/*"
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.logs_get.arn}:*"
      }
    ]
  })
}

# ---------- 역할: 저장·공개 (비공개 logs/*, 공개 content/logs/* + projectId 확인용 content/projects.json 읽기) ----------
locals {
  logs_write_statements = [
    {
      Effect   = "Allow"
      Action   = ["s3:GetObject", "s3:PutObject"]
      Resource = "${aws_s3_bucket.logs.arn}/logs/*"
    },
    {
      Effect   = "Allow"
      Action   = ["s3:GetObject", "s3:PutObject"]
      Resource = "${aws_s3_bucket.site.arn}/content/logs/*"
    },
    {
      Effect   = "Allow"
      Action   = "s3:GetObject"
      Resource = "${aws_s3_bucket.site.arn}/content/projects.json"
    },
    {
      Effect   = "Allow"
      Action   = "cloudfront:CreateInvalidation"
      Resource = aws_cloudfront_distribution.site.arn
    }
  ]
}

resource "aws_iam_role" "logs_put" {
  name               = "infra-resume-logs-put-role"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy" "logs_put" {
  name = "logs-write"
  role = aws_iam_role.logs_put.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat(local.logs_write_statements, [{
      Effect   = "Allow"
      Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
      Resource = "${aws_cloudwatch_log_group.logs_put.arn}:*"
    }])
  })
}

resource "aws_iam_role" "logs_publish" {
  name               = "infra-resume-logs-publish-role"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy" "logs_publish" {
  name = "logs-publish"
  role = aws_iam_role.logs_publish.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat(local.logs_write_statements, [{
      Effect   = "Allow"
      Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
      Resource = "${aws_cloudwatch_log_group.logs_publish.arn}:*"
    }])
  })
}

# ---------- Lambda ----------
resource "aws_lambda_function" "logs_get" {
  function_name    = "infra-resume-logs-get"
  role             = aws_iam_role.logs_get.arn
  runtime          = "python3.13"
  handler          = "logs_get.lambda_handler"
  architectures    = ["arm64"]
  timeout          = 5
  filename         = data.archive_file.logs["logs_get"].output_path
  source_code_hash = data.archive_file.logs["logs_get"].output_base64sha256

  environment {
    variables = { LOGS_BUCKET = aws_s3_bucket.logs.id }
  }

  depends_on = [aws_cloudwatch_log_group.logs_get, aws_iam_role_policy.logs_get]

  # 코드는 GitHub Actions(backend.yml)가 배포, Terraform은 설정·권한만 → 코드 차이는 무시
  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_function" "logs_put" {
  function_name    = "infra-resume-logs-put"
  role             = aws_iam_role.logs_put.arn
  runtime          = "python3.13"
  handler          = "logs_put.lambda_handler"
  architectures    = ["arm64"]
  timeout          = 10
  filename         = data.archive_file.logs["logs_put"].output_path
  source_code_hash = data.archive_file.logs["logs_put"].output_base64sha256

  environment {
    variables = {
      LOGS_BUCKET     = aws_s3_bucket.logs.id
      SITE_BUCKET     = aws_s3_bucket.site.id
      DISTRIBUTION_ID = aws_cloudfront_distribution.site.id
    }
  }

  depends_on = [aws_cloudwatch_log_group.logs_put, aws_iam_role_policy.logs_put]

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_function" "logs_publish" {
  function_name    = "infra-resume-logs-publish"
  role             = aws_iam_role.logs_publish.arn
  runtime          = "python3.13"
  handler          = "logs_publish.lambda_handler"
  architectures    = ["arm64"]
  timeout          = 10
  filename         = data.archive_file.logs["logs_publish"].output_path
  source_code_hash = data.archive_file.logs["logs_publish"].output_base64sha256

  environment {
    variables = {
      LOGS_BUCKET     = aws_s3_bucket.logs.id
      SITE_BUCKET     = aws_s3_bucket.site.id
      DISTRIBUTION_ID = aws_cloudfront_distribution.site.id
    }
  }

  depends_on = [aws_cloudwatch_log_group.logs_publish, aws_iam_role_policy.logs_publish]

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ---------- API 연결 (모두 관리자 전용: 기존 JWT 검사기) ----------
locals {
  logs_routes = {
    logs_get     = { route = "GET /logs/{projectId}", lambda = aws_lambda_function.logs_get, source = "GET/logs/*" }
    logs_put     = { route = "PUT /logs/{projectId}", lambda = aws_lambda_function.logs_put, source = "PUT/logs/*" }
    logs_publish = { route = "POST /logs/{projectId}/publish", lambda = aws_lambda_function.logs_publish, source = "POST/logs/*/publish" }
  }
}

resource "aws_apigatewayv2_integration" "logs" {
  for_each               = local.logs_routes
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = each.value.lambda.invoke_arn
  payload_format_version = "2.0"
}

# 라우트별 스로틀링(PUT·POST 초당 1건)은 backend.tf의 stage route_settings에서
resource "aws_apigatewayv2_route" "logs" {
  for_each           = local.logs_routes
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = each.value.route
  target             = "integrations/${aws_apigatewayv2_integration.logs[each.key].id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.admin.id
}

resource "aws_lambda_permission" "logs" {
  for_each      = local.logs_routes
  statement_id  = "AllowApiGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = each.value.lambda.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/${each.value.source}"
}

output "logs_bucket" {
  value = aws_s3_bucket.logs.id
}

output "logs_api_url" {
  value = "${trimsuffix(aws_apigatewayv2_stage.default.invoke_url, "/")}/logs"
}
