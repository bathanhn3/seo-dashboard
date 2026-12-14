/* Chạy đồng bộ trong <head>, trước khi vẽ trang: bật animation (trừ khi người dùng chọn giảm chuyển động)
   và áp chế độ sáng/tối đã lưu, để trang không bị nháy. Tách file riêng vì CSP không cho script nội tuyến. */
(function () {
  var de = document.documentElement;
  de.classList.add("js");
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) de.classList.add("anim");
  try { var t = localStorage.getItem("seo-theme"); if (t === "light" || t === "dark") de.dataset.theme = t; } catch (e) {}
})();
