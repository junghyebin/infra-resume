/* 본 사이트와 같은 밤 시간대(19~7시, index.html의 data-night-start/end)면 첫 화면 전에 다크 모드.
   CSP(script-src 'self') 때문에 인라인 대신 파일로, defer 없이 <head>에서 실행 */
(function () {
  function apply() {
    var root = document.documentElement;
    var start = Number(root.getAttribute("data-night-start"));
    var end = Number(root.getAttribute("data-night-end"));
    var hour = new Date().getHours();
    var night = start > end ? (hour >= start || hour < end) : (hour >= start && hour < end);
    // 본 사이트 "야간 모드" 버튼으로 고른 값이 있으면 우선
    var picked = null;
    try { picked = localStorage.getItem("color-mode"); } catch (e) {}
    if (picked === "night" || picked === "day") night = picked === "night";
    root.setAttribute("data-theme", night ? "night" : "day");
  }
  apply();
  // 5분마다·탭으로 돌아올 때 다시 확인
  setInterval(apply, 5 * 60 * 1000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) apply(); });
})();
