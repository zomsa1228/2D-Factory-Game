// Logi の会話の間はゲームの時間が止まる（2.102.0）ので、会話と関係の無い確認では、出来事の会話を出さない。使い方: await require('./no-talk')(page)
module.exports = (page) => page.addInitScript(() => {
  const timer = setInterval(() => {
    if (!window.game?.story) return;
    window.game.story.fire = () => {};
    clearInterval(timer);
  }, 5);
});
