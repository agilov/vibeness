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

// The whole film at once: Safari plays nothing from a server that does not send parts of a file.
const film = document.querySelector('.film');
const video = film.querySelector('video');
const status = film.querySelector('p');
let loading;
document.querySelector('.watch').addEventListener('click', async (event) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  film.showModal();
  status.hidden = false;
  try {
    loading ??= fetch(event.currentTarget.href).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(r.status))));
    const blob = await loading;
    if (!video.src) video.src = URL.createObjectURL(blob);
    status.hidden = true;
    video.currentTime = 0;
    if (film.open) await video.play().catch(() => {});
  } catch {
    loading = undefined;
    status.textContent = 'The demo could not be loaded. Try it again.';
  }
});
film.addEventListener('close', () => video.pause());
film.addEventListener('click', (event) => event.target === film && film.close());
