# ---------- 설정 저장소 ----------
resource "aws_dynamodb_table" "settings" {
  name         = "infra-resume-settings"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }
}

# ---------- 코드 압축 ----------
data "archive_file" "settings_get" {
  type        = "zip"
  source_file = "${path.module}/../backend/settings_get.py"
  output_path = "${path.module}/build/settings_get.zip"
}

data "archive_file" "settings_put" {
  type        = "zip"
  source_file = "${path.module}/../backend/settings_put.py"
  output_path = "${path.module}/build/settings_put.zip"
}

# ---------- 로그 그룹 ----------
resource "aws_cloudwatch_log_group" "settings_get" {
  name              = "/aws/lambda/infra-resume-settings-get"
  retention_in_days = 7
}

resource "aws_cloudwatch_log_group" "settings_put" {
  name              = "/aws/lambda/infra-resume-settings-put"
  retention_in_days = 30
}

# ---------- Lambda 공통 신뢰 정책 ----------
data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

# ---------- 읽기 전용 역할 ----------
resource "aws_iam_role" "settings_get" {
  name               = "infra-resume-settings-get-role"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy" "settings_get" {
  name = "settings-read"
  role = aws_iam_role.settings_get.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "dynamodb:GetItem"
        Resource = aws_dynamodb_table.settings.arn
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.settings_get.arn}:*"
      }
    ]
  })
}

# ---------- 쓰기 전용 역할 ----------
resource "aws_iam_role" "settings_put" {
  name               = "infra-resume-settings-put-role"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy" "settings_put" {
  name = "settings-write"
  role = aws_iam_role.settings_put.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "dynamodb:PutItem"
        Resource = aws_dynamodb_table.settings.arn
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.settings_put.arn}:*"
      }
    ]
  })
}

# ---------- Lambda 함수 ----------
resource "aws_lambda_function" "settings_get" {
  function_name    = "infra-resume-settings-get"
  role             = aws_iam_role.settings_get.arn
  runtime          = "python3.13"
  handler          = "settings_get.lambda_handler"
  architectures    = ["arm64"]
  timeout          = 5
  filename         = data.archive_file.settings_get.output_path
  source_code_hash = data.archive_file.settings_get.output_base64sha256

  environment {
    variables = { SETTINGS_TABLE = aws_dynamodb_table.settings.name }
  }

  depends_on = [aws_cloudwatch_log_group.settings_get, aws_iam_role_policy.settings_get]

  # 코드는 GitHub Actions(backend.yml)가 배포, Terraform은 설정·권한만 → 코드 차이는 무시
  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_function" "settings_put" {
  function_name    = "infra-resume-settings-put"
  role             = aws_iam_role.settings_put.arn
  runtime          = "python3.13"
  handler          = "settings_put.lambda_handler"
  architectures    = ["arm64"]
  timeout          = 5
  filename         = data.archive_file.settings_put.output_path
  source_code_hash = data.archive_file.settings_put.output_base64sha256

  environment {
    variables = { SETTINGS_TABLE = aws_dynamodb_table.settings.name }
  }

  depends_on = [aws_cloudwatch_log_group.settings_put, aws_iam_role_policy.settings_put]

  # 코드는 GitHub Actions(backend.yml)가 배포, Terraform은 설정·권한만 → 코드 차이는 무시
  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ---------- 로그인 토큰 검사기 (Cognito) ----------
resource "aws_apigatewayv2_authorizer" "admin" {
  api_id           = aws_apigatewayv2_api.http.id
  name             = "cognito-admin"
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]

  jwt_configuration {
    audience = [aws_cognito_user_pool_client.admin_web.id]
    issuer   = "https://${aws_cognito_user_pool.admin.endpoint}"
  }
}

# ---------- API 연결 ----------
resource "aws_apigatewayv2_integration" "settings_get" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.settings_get.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_integration" "settings_put" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.settings_put.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "settings_get" {
  api_id    = aws_apigatewayv2_api.http.id
  route_key = "GET /settings"
  target    = "integrations/${aws_apigatewayv2_integration.settings_get.id}"
}

resource "aws_apigatewayv2_route" "settings_put" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "PUT /settings"
  target             = "integrations/${aws_apigatewayv2_integration.settings_put.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.admin.id
}

resource "aws_lambda_permission" "settings_get" {
  statement_id  = "AllowApiGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.settings_get.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/GET/settings"
}

resource "aws_lambda_permission" "settings_put" {
  statement_id  = "AllowApiGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.settings_put.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/PUT/settings"
}

output "settings_url" {
  value = "${trimsuffix(aws_apigatewayv2_stage.default.invoke_url, "/")}/settings"
}