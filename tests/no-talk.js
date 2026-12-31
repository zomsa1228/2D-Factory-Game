// 会話と関係の無い確認で、出来事の会話（Logi のトースト）を出さない。使い方: await require('./no-talk')(page)
module.exports = (page) => page.addInitScript(() => {
  const timer = setInterval(() => {
    if (!window.game?.story) return;
    window.game.story.fire = () => {};
    clearInterval(timer);
  }, 5);
});
