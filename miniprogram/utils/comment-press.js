const HOLD_MS = 650;
const FADE_MS = 180;
const MOVE_TOLERANCE = 8;

module.exports = {
  beginCommentPress(event) {
    this.cancelCommentPress();
    // 互动按钮的子节点也继承事件标记，保留原生 tap 手势。
    if (event.mark?.commentReaction) return;
    const id = event.currentTarget.dataset.id;
    const touch = event.touches?.length === 1 && event.touches[0];
    if (!touch || !this.commentForMenu(id)) return;

    const press = this._commentPress = { id, touchId: touch.identifier, x: touch.clientX, y: touch.clientY };
    this.setData({ pressedCommentId: id });
    press.timer = setTimeout(() => {
      if (this._commentPress !== press) return;
      // 先让灰底淡出，再打开原生菜单，避免菜单遮罩盖住淡出过程。
      this.setData({ pressedCommentId: '' }, () => {
        if (this._commentPress !== press) return;
        press.timer = setTimeout(() => {
          if (this._commentPress !== press) return;
          this._commentPress = null;
          this.manageComment({ currentTarget: { dataset: { id } } });
        }, FADE_MS);
      });
    }, HOLD_MS - FADE_MS);
  },
  moveCommentPress(event) {
    const press = this._commentPress;
    if (!press) return;
    const touch = event.touches?.length === 1 && event.touches[0];
    if (!touch || touch.identifier !== press.touchId || Math.hypot(touch.clientX - press.x, touch.clientY - press.y) > MOVE_TOLERANCE) {
      this.cancelCommentPress();
    }
  },
  cancelCommentPress() {
    if (!this._commentPress) return;
    clearTimeout(this._commentPress.timer);
    this._commentPress = null;
    if (!this._dead && this.data.pressedCommentId) this.setData({ pressedCommentId: '' });
  },
};
