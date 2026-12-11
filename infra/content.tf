# =========================================================
# 콘텐츠 관리: 사이트 버킷 content/*.json 을 관리자만 API로 수정
# - 방문자는 CloudFront로 /content/*.json 을 직접 읽음 (Lambda 안 거침)
# - Lambda는 기능별로 분리, 각자 필요한 권한만
# =========================================================

# ---------- 사이트 버킷: 버전 관리 + 이전 버전 90일 뒤 삭제 ----------
# 별도 리소스로 추가 → aws_s3_bucket.site 자체는 바뀌지 않음(replace 없음)
resource "aws_s3_bucket_versioning" "site" {
  bucket = aws_s3_bucket.site.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "site" {
  bucket = aws_s3_bucket.site.id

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

  depends_on = [aws_s3_bucket_versioning.site]
}

# 관리자 페이지가 presigned POST로 사진을 바로 올릴 수 있게 (사이트 주소에서 오는 POST만)
resource "aws_s3_bucket_cors_configuration" "site" {
  bucket = aws_s3_bucket.site.id

  cors_rule {
    allowed_origins = ["https://${local.domain}", "https://www.${local.domain}"]
    allowed_methods = ["POST"]
    allowed_headers = ["*"]
    max_age_seconds = 300
  }
}

# ---------- 코드 압축 (각 Lambda + 공통 검증 모듈) ----------
data "archive_file" "content_get_admin" {
  type        = "zip"
  output_path = "${path.module}/build/content_get_admin.zip"

  source {
    content  = file("${path.module}/../backend/content_get_admin.py")
    filename = "content_get_admin.py"
  }
  source {
    content  = file("${path.module}/../backend/content_common.py")
    filename = "content_common.py"
  }
}

data "archive_file" "content_put" {
  type        = "zip"
  output_path = "${path.module}/build/content_put.zip"

  source {
    content  = file("${path.module}/../backend/content_put.py")
    filename = "content_put.py"
  }
  source {
    content  = file("${path.module}/../backend/content_common.py")
    filename = "content_common.py"
  }
}

data "archive_file" "uploads_presign" {
  type        = "zip"
  output_path = "${path.module}/build/uploads_presign.zip"

  source {
    content  = file("${path.module}/../backend/uploads_presign.py")
    filename = "uploads_presign.py"
  }
  source {
    content  = file("${path.module}/../backend/content_common.py")
    filename = "content_common.py"
  }
}

# ---------- 로그 그룹 (쓰기 30일, 읽기 7일) ----------
resource "aws_cloudwatch_log_group" "content_get_admin" {
  name              = "/aws/lambda/infra-resume-content-get-admin"
  retention_in_days = 7
}

resource "aws_cloudwatch_log_group" "content_put" {
  name              = "/aws/lambda/infra-resume-content-put"
  retention_in_days = 30
}

resource "aws_cloudwatch_log_group" "uploads_presign" {
  name              = "/aws/lambda/infra-resume-uploads-presign"
  retention_in_days = 30
}

# ---------- 역할: 관리자 읽기 (content/* GetObject) ----------
resource "aws_iam_role" "content_get_admin" {
  name               = "infra-resume-content-get-admin-role"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy" "content_get_admin" {
  name = "content-read"
  role = aws_iam_role.content_get_admin.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "s3:GetObject"
        Resource = "${aws_s3_bucket.site.arn}/content/*"
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.content_get_admin.arn}:*"
      }
    ]
  })
}

# ---------- 역할: 관리자 쓰기 (content/* Get·Put + 이 배포 무효화) ----------
resource "aws_iam_role" "content_put" {
  name               = "infra-resume-content-put-role"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy" "content_put" {
  name = "content-write"
  role = aws_iam_role.content_put.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject"]
        Resource = "${aws_s3_bucket.site.arn}/content/*"
      },
      {
        Effect   = "Allow"
        Action   = "cloudfront:CreateInvalidation"
        Resource = aws_cloudfront_distribution.site.arn
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.content_put.arn}:*"
      }
    ]
  })
}

# ---------- 역할: 사진 업로드 서명 (uploads/* PutObject) ----------
resource "aws_iam_role" "uploads_presign" {
  name               = "infra-resume-uploads-presign-role"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy" "uploads_presign" {
  name = "uploads-write"
  role = aws_iam_role.uploads_presign.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "s3:PutObject"
        Resource = "${aws_s3_bucket.site.arn}/uploads/*"
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.uploads_presign.arn}:*"
      }
    ]
  })
}

# ---------- Lambda ----------
resource "aws_lambda_function" "content_get_admin" {
  function_name    = "infra-resume-content-get-admin"
  role             = aws_iam_role.content_get_admin.arn
  runtime          = "python3.13"
  handler          = "content_get_admin.lambda_handler"
  architectures    = ["arm64"]
  timeout          = 5
  filename         = data.archive_file.content_get_admin.output_path
  source_code_hash = data.archive_file.content_get_admin.output_base64sha256

  environment {
    variables = { SITE_BUCKET = aws_s3_bucket.site.id }
  }

  depends_on = [aws_cloudwatch_log_group.content_get_admin, aws_iam_role_policy.content_get_admin]

  # 코드는 GitHub Actions(backend.yml)가 배포, Terraform은 설정·권한만 → 코드 차이는 무시
  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_function" "content_put" {
  function_name    = "infra-resume-content-put"
  role             = aws_iam_role.content_put.arn
  runtime          = "python3.13"
  handler          = "content_put.lambda_handler"
  architectures    = ["arm64"]
  timeout          = 10
  filename         = data.archive_file.content_put.output_path
  source_code_hash = data.archive_file.content_put.output_base64sha256

  environment {
    variables = {
      SITE_BUCKET     = aws_s3_bucket.site.id
      DISTRIBUTION_ID = aws_cloudfront_distribution.site.id
    }
  }

  depends_on = [aws_cloudwatch_log_group.content_put, aws_iam_role_policy.content_put]

  # 코드는 GitHub Actions(backend.yml)가 배포, Terraform은 설정·권한만 → 코드 차이는 무시
  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_function" "uploads_presign" {
  function_name    = "infra-resume-uploads-presign"
  role             = aws_iam_role.uploads_presign.arn
  runtime          = "python3.13"
  handler          = "uploads_presign.lambda_handler"
  architectures    = ["arm64"]
  timeout          = 5
  filename         = data.archive_file.uploads_presign.output_path
  source_code_hash = data.archive_file.uploads_presign.output_base64sha256

  environment {
    variables = { SITE_BUCKET = aws_s3_bucket.site.id }
  }

  depends_on = [aws_cloudwatch_log_group.uploads_presign, aws_iam_role_policy.uploads_presign]

  # 코드는 GitHub Actions(backend.yml)가 배포, Terraform은 설정·권한만 → 코드 차이는 무시
  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ---------- API 연결 (모두 관리자 전용: 기존 JWT 검사기) ----------
resource "aws_apigatewayv2_integration" "content_get_admin" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.content_get_admin.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_integration" "content_put" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.content_put.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_integration" "uploads_presign" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.uploads_presign.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "content_get_admin" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "GET /content/{name}"
  target             = "integrations/${aws_apigatewayv2_integration.content_get_admin.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.admin.id
}

# 라우트별 스로틀링(초당 1건)은 backend.tf의 stage route_settings에서
resource "aws_apigatewayv2_route" "content_put" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "PUT /content/{name}"
  target             = "integrations/${aws_apigatewayv2_integration.content_put.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.admin.id
}

resource "aws_apigatewayv2_route" "uploads_presign" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "POST /uploads"
  target             = "integrations/${aws_apigatewayv2_integration.uploads_presign.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.admin.id
}

resource "aws_lambda_permission" "content_get_admin" {
  statement_id  = "AllowApiGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.content_get_admin.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/GET/content/*"
}

resource "aws_lambda_permission" "content_put" {
  statement_id  = "AllowApiGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.content_put.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/PUT/content/*"
}

resource "aws_lambda_permission" "uploads_presign" {
  statement_id  = "AllowApiGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.uploads_presign.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/POST/uploads"
}

output "content_api_url" {
  value = "${trimsuffix(aws_apigatewayv2_stage.default.invoke_url, "/")}/content"
}

output "uploads_url" {
  value = "${trimsuffix(aws_apigatewayv2_stage.default.invoke_url, "/")}/uploads"
}
