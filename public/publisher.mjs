document.addEventListener('click', async event => {
  const button = event.target.closest('[data-mid][data-enable]');
  if (!button) return;
  button.disabled = true;
  const message = document.getElementById('partner-message');
  try {
    const response = await fetch('/api/owner/partner', {method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({mid:button.dataset.mid, enabled:button.dataset.enable === 'true'})});
    if (!response.ok) throw new Error((await response.json()).error || 'Partner setting failed.');
    location.reload();
  } catch (error) {
    message.textContent = error.message;
    button.disabled = false;
  }
});
