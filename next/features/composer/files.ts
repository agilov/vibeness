import type { NewChip } from '@vibeness/sdk/window/internal';

const PICTURE = /^image\/(png|jpeg|gif|webp)$/;
const MOST_PICTURE = 10 * 1024 * 1024;
const MOST_TEXT = 512 * 1024;

export const asBase64 = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.readAsDataURL(file);
  });

/** By what is in it: many kinds of text have a type that says nothing. */
async function isText(file: File): Promise<boolean> {
  try {
    return !new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()).includes('\0');
  } catch {
    return false;
  }
}

/** What agents can look at becomes chips. For the rest it is said why not. */
export async function readFiles(files: File[]): Promise<{ chips: NewChip[]; refused: string[] }> {
  const chips: NewChip[] = [];
  const refused: string[] = [];
  for (const file of files) {
    const isPicture = PICTURE.test(file.type);
    if (file.size === 0) refused.push(`${file.name} is empty.`);
    else if (file.size > (isPicture ? MOST_PICTURE : MOST_TEXT)) refused.push(`${file.name} is too large${isPicture ? '' : ': mention it with @ instead'}.`);
    else if (!isPicture && !(await isText(file))) refused.push(`${file.name} is neither a text nor a picture.`);
    else chips.push({ kind: 'file', name: file.name, type: isPicture ? file.type : 'text/plain', data: await asBase64(file) });
  }
  return { chips, refused };
}
