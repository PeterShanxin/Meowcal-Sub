// Stands in the head of every page, between script tags, as it is here. On the days when a
// theme can be on, the whole theme is fetched together with the page's own styles, and the
// first picture waits a moment for it, so the snow is there from the start. On a slow
// connection the page comes first and the theme fades in after it.
{
  const at = document.currentScript.dataset.at;
  const asked = new URLSearchParams(location.search).get("holiday");
  const today = new Date(asked || Date.now());
  const day = (today.getMonth() + 1) * 100 + today.getDate();
  // Lunar New Year moves between 21 January and 21 February.
  const near = day >= 1212 || day <= 103 || (day >= 114 && day <= 307);
  const slow = /[23]g/.test(navigator.connection?.effectiveType);
  const parts = ["holiday", "scene", "idle", "settle", "art", "site"]
    .map((part) => `<link rel=modulepreload href=${at}${part}.js>`)
    .join("");
  if (near && slow) {
    requestAnimationFrame(() => {
      document.head.insertAdjacentHTML("beforeend", parts);
      const late = document.createElement("script");
      late.type = "module";
      late.src = `${at}ready.js`;
      document.head.append(late);
    });
  } else {
    const tag = "script"; // This stands between script tags itself.
    // Only a script that the parser meets waits for the styles and can hold the first picture.
    document.write(
      near
        ? `${parts}<${tag} type=module blocking=render src=${at}ready.js></${tag}>`
        : `<${tag} type=module src=${at}holiday.js></${tag}>`,
    );
    const held = document.querySelector("script[blocking]");
    setTimeout(() => held?.removeAttribute("blocking"), 400);
  }
}
