export default defineBackground(() => {
  console.info('[foodish] background started', { id: browser.runtime.id });
});
