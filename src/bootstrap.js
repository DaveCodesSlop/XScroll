void import(browser.runtime.getURL("src/content.js")).catch(error => {
  console.error("XScroll failed to start", error);
});
