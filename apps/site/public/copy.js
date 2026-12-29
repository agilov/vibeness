const box = document.querySelector('.install');
const button = box.querySelector('button');
if (navigator.clipboard) button.hidden = false;
button.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(box.querySelector('code').textContent);
    button.textContent = 'Copied';
  } catch {
    getSelection().selectAllChildren(box.querySelector('code'));
  }
  setTimeout(() => (button.textContent = 'Copy'), 1600);
});
