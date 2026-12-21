function bindKeyboardEvents() {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.drawerOpen) {
      setDrawerOpen(false);
    }
  });

  document.getElementById('answer-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (state.answered) {
        goToNextCard();
      } else {
        handleInputAnswer();
      }
    }
  });
}
