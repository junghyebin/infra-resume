// CloudFront Function (cloudfront-js-2.0, viewer-request) — 폴더 주소(/lab/, /admin/)로 접속
// 규칙 (위에서부터 먼저 맞는 것 하나만):
//   1) /content/, /data/, /uploads/ 아래와 루트 / 는 그대로
//   2) /로 끝나면 S3에는 index.html을 붙여 요청 (주소창은 그대로)
//   3) /index.html로 끝나면 같은 폴더 주소로 301 (예: /lab/index.html → /lab/, 쿼리스트링 유지)
//   4) 마지막 부분에 점이 없으면 끝에 / 를 붙여 301 (예: /admin → /admin/, 쿼리스트링 유지)
//   5) 그 외(확장자가 있는 파일: .css .js .json .jpg .webp .pdf …)는 그대로
// Location은 경로만 넣어서 www로 들어오면 www 그대로 유지
//
// 확인 방법 (node 없이):
//   - apply 전후 콘솔 CloudFront > Functions > infra-resume-rewrite > Test 에서 URL 바꿔 가며 실행
//   - CLI: aws cloudfront test-function --name infra-resume-rewrite --stage LIVE \
//          --if-match <ETag> --event-object fileb://event.json
//     (event.json 예: {"version":"1.0","context":{"eventType":"viewer-request"},
//                      "viewer":{"ip":"1.2.3.4"},"request":{"method":"GET","uri":"/admin",
//                      "querystring":{"a":{"value":"1"}},"headers":{},"cookies":{}}})
//   - apply 후: curl -I https://hyebinjung.com/admin            → 301, location: /admin/
//               curl -I https://hyebinjung.com/lab/index.html   → 301, location: /lab/
//               curl -I https://hyebinjung.com/lab/             → 200
//               curl -I https://hyebinjung.com/data/projects.json → 200

var SKIP_DIRS = ["/content", "/data", "/uploads"];

// event의 쿼리스트링 값은 받은 그대로 다시 이어 붙임 (Cognito ?code=…&state=… 유지)
function querySuffix(querystring) {
  var parts = [];
  for (var key in querystring) {
    var item = querystring[key];
    var values = item.multiValue ? item.multiValue : [item];
    for (var i = 0; i < values.length; i++) {
      parts.push(values[i].value === "" ? key : key + "=" + values[i].value);
    }
  }
  return parts.length ? "?" + parts.join("&") : "";
}

function redirect(location) {
  return {
    statusCode: 301,
    statusDescription: "Moved Permanently",
    headers: {
      location: { value: location },
      "cache-control": { value: "max-age=3600" }
    }
  };
}

function handler(event) {
  var request = event.request;
  var uri = request.uri;

  for (var i = 0; i < SKIP_DIRS.length; i++) {
    var dir = SKIP_DIRS[i];
    if (uri === dir || uri.indexOf(dir + "/") === 0) return request;
  }

  if (uri === "/") return request;

  if (uri.endsWith("/")) {
    request.uri = uri + "index.html";
    return request;
  }

  if (uri.endsWith("/index.html")) {
    return redirect(uri.slice(0, -"index.html".length) + querySuffix(request.querystring));
  }

  var last = uri.slice(uri.lastIndexOf("/") + 1);
  if (last.indexOf(".") === -1) {
    return redirect(uri + "/" + querySuffix(request.querystring));
  }

  return request;
}
