# DynamoDB
resource "aws_dynamodb_table" "visitors" {
  name         = "infra-resume-visitors"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }
}

# Lambda 코드
data "archive_file" "lambda" {
  type        = "zip"
  source_file = "${path.module}/../backend/lambda_function.py"
  output_path = "${path.module}/build/lambda.zip"
}

# 로그 그룹(CloudWatch Logs)
resource "aws_cloudwatch_log_group" "lambda" {
  name              = "/aws/lambda/infra-resume-visitor-counter"
  retention_in_days = 7
}

# IAM 역할과 권한
resource "aws_iam_role" "lambda" {
  name = "infra-resume-visitor-counter-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "dynamodb_update" {
  name = "infra-resume-dynamodb-updateitem"
  role = aws_iam_role.lambda.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "dynamodb:UpdateItem"
      Resource = aws_dynamodb_table.visitors.arn
    }]
  })
}

resource "aws_iam_role_policy" "logs" {
  name = "infra-resume-lambda-logs"
  role = aws_iam_role.lambda.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
      Resource = "${aws_cloudwatch_log_group.lambda.arn}:*"
    }]
  })
}

# Lambda 함수
resource "aws_lambda_function" "counter" {
  function_name    = "infra-resume-visitor-counter"
  role             = aws_iam_role.lambda.arn
  runtime          = "python3.13"
  handler          = "lambda_function.lambda_handler"
  architectures    = ["arm64"]
  timeout          = 5
  filename         = data.archive_file.lambda.output_path
  source_code_hash = data.archive_file.lambda.output_base64sha256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.visitors.name
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.lambda,
    aws_iam_role_policy.logs,
  ]

  # 코드는 GitHub Actions(backend.yml)가 배포, Terraform은 설정·권한만 → 코드 차이는 무시
  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

#API Gateway
resource "aws_apigatewayv2_api" "http" {
  name          = "infra-resume-api"
  protocol_type = "HTTP"

  cors_configuration {
    allow_origins = ["https://hyebinjung.com", "https://www.hyebinjung.com"]
    allow_methods  = ["GET", "PUT", "POST"]
    allow_headers  = ["authorization", "content-type", "if-match"]
    expose_headers = ["etag"]
    max_age        = 300
  }
}

resource "aws_apigatewayv2_integration" "lambda" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.counter.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "count" {
  api_id    = aws_apigatewayv2_api.http.id
  route_key = "GET /count"
  target    = "integrations/${aws_apigatewayv2_integration.lambda.id}"
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.http.id
  name        = "$default"
  auto_deploy = true

  default_route_settings {
    throttling_burst_limit = 10
    throttling_rate_limit  = 5
  }

  # 관리자 쓰기 경로는 초당 1건 정도로 낮게 (content.tf)
  route_settings {
    route_key              = "PUT /content/{name}"
    throttling_burst_limit = 2
    throttling_rate_limit  = 1
  }

  route_settings {
    route_key              = "POST /uploads"
    throttling_burst_limit = 2
    throttling_rate_limit  = 1
  }

  # 개발 기록 저장·공개 (logs.tf)
  route_settings {
    route_key              = "PUT /logs/{projectId}"
    throttling_burst_limit = 2
    throttling_rate_limit  = 1
  }

  route_settings {
    route_key              = "POST /logs/{projectId}/publish"
    throttling_burst_limit = 2
    throttling_rate_limit  = 1
  }

  # route_settings가 가리키는 라우트가 먼저 있어야 함
  depends_on = [aws_apigatewayv2_route.content_put, aws_apigatewayv2_route.uploads_presign, aws_apigatewayv2_route.logs]
}

resource "aws_lambda_permission" "apigw" {
  statement_id  = "AllowApiGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.counter.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/*/count"
}

# 결과 출력
output "api_url" {
  value = "${trimsuffix(aws_apigatewayv2_stage.default.invoke_url, "/")}/count"
}