# ---------- 사용자 저장소: 관리자 1명만 ----------
resource "aws_cognito_user_pool" "admin" {
  name                     = "infra-resume-admin"
  user_pool_tier           = "ESSENTIALS"
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]
  mfa_configuration        = "ON"

  software_token_mfa_configuration {
    enabled = true
  }

  admin_create_user_config {
    allow_admin_create_user_only = true
  }

  password_policy {
    minimum_length                   = 12
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = true
    temporary_password_validity_days = 3
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }
}

# ---------- 로그인 화면 주소 ----------
resource "aws_cognito_user_pool_domain" "admin" {
  domain                = "hyebinjung-admin"
  user_pool_id          = aws_cognito_user_pool.admin.id
  managed_login_version = 1
}

# ---------- 관리자 페이지(앱) 등록 ----------
resource "aws_cognito_user_pool_client" "admin_web" {
  name         = "admin-web"
  user_pool_id = aws_cognito_user_pool.admin.id

  generate_secret                      = false
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email"]
  supported_identity_providers         = ["COGNITO"]

  # 폴더 주소(/admin/)로 전환 중: 확인이 끝나면 /admin/index.html 은 지울 예정
  callback_urls = ["https://hyebinjung.com/admin/", "https://hyebinjung.com/admin/index.html"]
  logout_urls   = ["https://hyebinjung.com/admin/", "https://hyebinjung.com/admin/index.html"]

  explicit_auth_flows           = ["ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors = "ENABLED"

  access_token_validity  = 1
  id_token_validity      = 1
  refresh_token_validity = 1

  token_validity_units {
    access_token  = "hours"
    id_token      = "hours"
    refresh_token = "days"
  }
}

output "cognito_user_pool_id" {
  value = aws_cognito_user_pool.admin.id
}

output "cognito_client_id" {
  value = aws_cognito_user_pool_client.admin_web.id
}

output "cognito_login_url" {
  value = "https://${aws_cognito_user_pool_domain.admin.domain}.auth.ap-northeast-2.amazoncognito.com/login?client_id=${aws_cognito_user_pool_client.admin_web.id}&response_type=code&scope=openid+email&redirect_uri=https://hyebinjung.com/admin/"
}