import type { CustomizeSection } from './components/CustomizePage';

/** One thing in the settings that the search can find. */
export interface SettingEntry {
  title: string;
  where: string;
  open: { section: CustomizeSection; harness?: 'active' } | { profile: true };
  /** Other words for it, also in Russian. */
  words: string;
}

export const SETTINGS: SettingEntry[] = [
  { title: 'Harnesses', where: 'Settings', open: { section: 'harnesses' }, words: 'agents cli claude codex antigravity pi install агенты харнесы установить' },
  { title: 'Account of a harness', where: 'Harnesses', open: { section: 'harnesses', harness: 'active' }, words: 'login sign in out switch логин вход войти выйти аккаунт сменить' },
  { title: 'Config folder', where: 'Harnesses', open: { section: 'harnesses', harness: 'active' }, words: 'directory path claude_config_dir codex_home папка директория конфиг путь' },
  { title: 'Test & refresh models', where: 'Harnesses', open: { section: 'harnesses', harness: 'active' }, words: 'connection check модели обновить проверить подключение' },
  { title: 'Theme', where: 'Design System', open: { section: 'design-system' }, words: 'look colours colors style тема оформление цвета стиль вид' },
  { title: 'Appearance: dark or light', where: 'Design System', open: { section: 'design-system' }, words: 'night day mode темная светлая тема ночь день' },
  { title: 'Density', where: 'Design System', open: { section: 'design-system' }, words: 'compact comfortable size spacing плотность размер отступы компактно' },
  { title: 'Surface, radius and lines', where: 'Design System', open: { section: 'design-system' }, words: 'corners round background фон скругление углы линии' },
  { title: 'Remote hosts', where: 'Settings', open: { section: 'hosts' }, words: 'machines server pairing relay computer connect удаленные хосты машины сервер подключить компьютер' },
  { title: 'Import chats', where: 'Settings', open: { section: 'import-sessions' }, words: 'sessions terminal history импорт чаты сессии история терминал' },
  { title: 'Git & Updates', where: 'Settings', open: { section: 'git-updates' }, words: 'version upgrade branch обновления версия обновить ветка' },
  { title: 'Profile name, colour and icon', where: 'Profile', open: { profile: true }, words: 'rename color emoji профиль имя цвет иконка переименовать' },
  { title: 'Default folder', where: 'Profile', open: { profile: true }, words: 'project directory workspace папка проект по умолчанию директория' },
  { title: 'Agents may read other chats', where: 'Profile', open: { profile: true }, words: 'access search privacy доступ агентам читать чаты приватность' },
  { title: 'Websites with access', where: 'Profile', open: { profile: true }, words: 'guest link site permission сайты доступ ссылка гость' },
];

const clean = (text: string) => text.toLowerCase().replaceAll('ё', 'е');

/** Every word of the query has to begin a word of the entry. */
export function findSettings(query: string): SettingEntry[] {
  const wanted = clean(query).split(/\s+/).filter(Boolean);
  if (wanted.length === 0) return [];
  // Russian endings: «темы» means «тема».
  const start = (word: string) => (/[а-я]/.test(word) && word.length > 3 ? word.slice(0, -1) : word);
  return SETTINGS.filter((entry) => {
    const words = clean(`${entry.title} ${entry.where} ${entry.words}`).split(/[^\p{L}\p{N}_]+/u);
    return wanted.every((w) => words.some((word) => word.startsWith(start(w))));
  });
}
