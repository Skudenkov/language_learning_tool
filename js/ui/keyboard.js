function bindKeyboardEvents() {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.drawerOpen) {
        setDrawerOpen(false);
      } else if (state.settingsOpen) {
        closeSettingsScreen();
      }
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
