/**
 * What is public, as one list: `bun run api` brings `api/1.json` up to date. After the first release (`"released": true` in
 * it), the list only grows: whatever would be missing or different is an error, because some feature out there counts on it.
 * What is different and still fits everything that was made before goes into `api/allowed.json`, with the reason.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { REACT } from '../src/platform/builder.ts';

const ROOT = path.join(import.meta.dir, '..');
const FILE = path.join(ROOT, 'api/1.json');
const MUSEUM = path.join(ROOT, 'test/museum');
const ALLOWED = path.join(ROOT, 'api/allowed.json');

const DOORS = { '@vibeness/sdk': 'src/sdk/core.ts', '@vibeness/sdk/window': 'src/sdk/window.tsx' };
/** Files that may only be added to. A public name that leads anywhere else would freeze something that nobody has thought of. */
const PUBLIC = ['src/sdk/core.ts', 'src/sdk/window.tsx', 'src/sdk/types.ts', 'src/sdk/parts.tsx', 'src/sdk/draw.tsx', 'src/sdk/keys.ts', 'src/sdk/mark.tsx', 'src/kernel/cell.ts', 'src/kernel/point.ts'];
/** A feature makes these, so what is added to them has to be optional. The values of all points belong here, too. */
const GIVEN = ['AddOptions', 'AgentKind', 'AgentTool', 'Account', 'ChatStart', 'Draft', 'Found', 'Logged', 'Mark', 'MenuItem', 'Opinion', 'StateOptions', 'ToolContent'];

export interface Api {
  released: boolean;
  /** By what it is: where it is found, and its name. */
  names: Record<string, string>;
}

const short = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s+/g, ' ').trim();

/** Everything that a feature can count on. `leaks`: public names that lead into what is not. */
export function publicApi(): { names: Record<string, string>; leaks: string[] } {
  const config = ts.parseJsonConfigFileContent(ts.readConfigFile(path.join(ROOT, 'tsconfig.json'), ts.sys.readFile).config, ts.sys, ROOT);
  const program = ts.createProgram(Object.values(DOORS).map((file) => path.join(ROOT, file)), config.options);
  const checker = program.getTypeChecker();
  const names: Record<string, string> = {};
  const leaks = new Set<string>();
  const isOurs = (node: ts.Node) => !node.getSourceFile().fileName.includes('/node_modules/');
  const placeOf = (node: ts.Node) => path.relative(ROOT, node.getSourceFile().fileName);
  const seen = new Set<ts.Symbol>();

  const real = (symbol: ts.Symbol) => (symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol);
  const members = (name: string, node: ts.InterfaceDeclaration | ts.TypeLiteralNode) => {
    for (const member of node.members) {
      const key = `${name}.${member.name?.getText() ?? '[]'}${'questionToken' in member && member.questionToken ? '?' : ''}`;
      const inner = ts.isPropertySignature(member) && member.type;
      if (inner && ts.isTypeLiteralNode(inner)) {
        names[key] = '{}';
        members(key, inner);
      } else names[key] = short(member.getText()).replace(/;$/, '');
    }
  };
  /** Every type that is named in there is public, too. */
  const follow = (node: ts.Node, from: string) => {
    if (ts.isTypeReferenceNode(node) || ts.isExpressionWithTypeArguments(node) || ts.isTypeQueryNode(node)) {
      const at = ts.isTypeReferenceNode(node) ? node.typeName : ts.isTypeQueryNode(node) ? node.exprName : node.expression;
      const symbol = checker.getSymbolAtLocation(at);
      if (symbol) take(real(symbol), from);
    }
    if (ts.isBlock(node)) return;
    ts.forEachChild(node, (child) => follow(child, from));
  };
  const take = (symbol: ts.Symbol, from: string) => {
    if (seen.has(symbol) || symbol.flags & ts.SymbolFlags.TypeParameter) return;
    seen.add(symbol);
    for (const node of symbol.declarations ?? []) {
      if (!isOurs(node) || ts.isTypeParameterDeclaration(node)) continue;
      if (!PUBLIC.includes(placeOf(node)) && !ts.isVariableDeclaration(node) && !ts.isFunctionDeclaration(node)) leaks.add(`${from} leads to ${symbol.name} in ${placeOf(node)}`);
      if (ts.isInterfaceDeclaration(node)) {
        names[symbol.name] = `interface${short(node.typeParameters?.map((p) => p.getText()).join(', ') ?? '') && `<${node.typeParameters!.map((p) => p.getText()).join(', ')}>`}${node.heritageClauses ? ` ${node.heritageClauses.map((h) => h.getText()).join(' ')}` : ''}`;
        members(symbol.name, node);
      } else if (ts.isTypeAliasDeclaration(node)) {
        if (ts.isTypeLiteralNode(node.type)) {
          names[symbol.name] = 'type';
          members(symbol.name, node.type);
        } else names[symbol.name] = short(node.type.getText());
      } else continue;
      follow(node, symbol.name);
    }
  };

  for (const [door, file] of Object.entries(DOORS)) {
    const source = program.getSourceFile(path.join(ROOT, file))!;
    for (const exported of checker.getExportsOfModule(checker.getSymbolAtLocation(source)!)) {
      const symbol = real(exported);
      names[`${door}: ${exported.name}`] = symbol.flags & ts.SymbolFlags.Value ? 'value' : 'type';
      take(symbol, exported.name);
      const value = symbol.valueDeclaration;
      if (!value || !(symbol.flags & ts.SymbolFlags.Value)) continue;
      const type = checker.getTypeOfSymbolAtLocation(symbol, value);
      follow(value, exported.name);
      const text = (t: ts.Type) => checker.typeToString(t, value, ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope);
      const made = ts.isVariableDeclaration(value) && value.initializer && ts.isCallExpression(value.initializer) ? value.initializer : null;
      const kind = made && /^point\.(\w+)$/.exec(made.expression.getText())?.[1];
      if (!kind) {
        names[`${door} ${exported.name}()`] = text(type);
        continue;
      }
      // A place to add to: its id is on the disk of users, and each field of what is put there counts for itself.
      names[`${exported.name}()`] = `point.${kind} ${made.arguments[0]!.getText()}`;
      const put = made.typeArguments?.[0];
      if (put && ts.isTypeLiteralNode(put)) {
        names[`${exported.name}{}`] = '{}';
        members(`${exported.name}{}`, put);
      }
      else if (put) names[`${exported.name}{}`] = short(put.getText());
    }
  }

  // The design system, as features are told of it.
  const ui = ts.createSourceFile('ui.d.ts', readFileSync(path.join(ROOT, 'src/devtools/package/ui.d.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
  for (const node of ui.statements) if (ts.isFunctionDeclaration(node)) names[`@vibeness/ui: ${node.name!.text}`] = short(node.getText()).replace(/^export declare function \w+/, '');
  names['@vibeness/markdown: Markdown'] = '({ text }: { text: string })';
  const tokens = path.join(ROOT, '../packages/ui/src/tokens');
  for (const file of readdirSync(tokens)) for (const [, name] of readFileSync(path.join(tokens, file), 'utf8').matchAll(/^\s*(--[a-z][\w-]*)\s*:/gm)) names[`token ${name}`] = 'css';
  // `feature.json`: what a field may be is said by the types there.
  const base = ts.createSourceFile('features.ts', readFileSync(path.join(ROOT, 'src/base/features.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
  const profiles = ts.createSourceFile('profiles.ts', readFileSync(path.join(ROOT, 'src/base/profiles.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
  for (const [name, file] of [['Manifest', base], ['Uses', base], ['Setting', profiles]] as const)
    for (const node of file.statements)
      if (ts.isInterfaceDeclaration(node) && node.name.text === name) {
        names[`feature.json ${name}`] = '{}';
        members(`feature.json ${name}`, node);
      }
  return { names: Object.fromEntries(Object.entries(names).sort(([a], [b]) => (a < b ? -1 : 1))), leaks: [...leaks].sort() };
}

/** What the window shares: a feature that imports a name that is gone does not load at all. */
export async function sharedNames(): Promise<Record<string, string>> {
  // In a process of its own, because React has more names while one develops, and a release has not.
  const ask = `const all = {}; for (const m of ${JSON.stringify([...REACT, 'lucide-react'])}) all[m] = Object.keys(await import(m)); console.log(JSON.stringify(all));`;
  const { stdout, stderr, exitCode } = Bun.spawnSync([process.execPath, '-e', ask], { cwd: ROOT, env: { ...process.env, NODE_ENV: 'production' } });
  if (exitCode !== 0) throw new Error(stderr.toString());
  const found = JSON.parse(stdout.toString()) as Record<string, string[]>;
  const all = Object.entries(found).flatMap(([module, names]) => names.filter((name) => name !== 'default' && /^[A-Za-z]\w*$/.test(name)).map((name) => `${module}: ${name}`));
  return Object.fromEntries(all.sort().map((name) => [name, 'shared']));
}

/** Why `now` breaks something that was made for `before`. */
export function broken(before: Record<string, string>, now: Record<string, string>, allowed: Record<string, string> = {}): string[] {
  const said: string[] = [];
  for (const [key, text] of Object.entries(before)) {
    if (key in allowed) continue;
    if (!(key in now)) said.push(`${key} is gone`);
    else if (now[key] !== text) said.push(`${key} was “${text}” and is “${now[key]}”`);
  }
  for (const key of Object.keys(now)) {
    if (key in before || key in allowed || key.endsWith('?')) continue;
    const owner = key.slice(0, key.lastIndexOf('.'));
    // Of something new, everything may be asked for.
    if (owner in before && (GIVEN.includes(owner.split(/[.{]/)[0]!) || key.includes('{}.') || key.startsWith('feature.json'))) said.push(`${key} is new and not optional, and features from before do not have it`);
  }
  return said;
}

export const readApi = (): Api => JSON.parse(readFileSync(FILE, 'utf8')) as Api;
export const readAllowed = (): Record<string, string> => (existsSync(ALLOWED) ? JSON.parse(readFileSync(ALLOWED, 'utf8')) : {});

/** The features in the museum, by the hash of every file. After a release, nobody changes them. */
export function sealed(): Record<string, string> {
  const files = [...new Bun.Glob('*/**/*').scanSync({ cwd: MUSEUM, dot: true })].filter((name) => /^\d+\//.test(name)).sort();
  return Object.fromEntries(files.map((name) => [name, createHash('sha256').update(readFileSync(path.join(MUSEUM, name))).digest('hex').slice(0, 32)]));
}

if (import.meta.main) {
  const { names, leaks } = publicApi();
  const now = { ...names, ...(await sharedNames()) };
  const before: Api = existsSync(FILE) ? readApi() : { released: false, names: {} };
  const problems = [...leaks, ...(before.released ? broken(before.names, now, readAllowed()) : [])];
  if (problems.length > 0) {
    console.error(`${problems.join('\n')}\n\nNothing was written. See docs/HUB.md, “Compatibility”.`);
    process.exit(1);
  }
  // Whatever is new in the museum is sealed with this release, and what was sealed before stays.
  if (before.released || process.argv.includes('--released')) {
    const seal = path.join(MUSEUM, 'sealed.json');
    const known = existsSync(seal) ? (JSON.parse(readFileSync(seal, 'utf8')) as Record<string, string>) : {};
    const files = sealed();
    const changed = Object.keys(known).filter((name) => files[name] !== known[name]);
    if (changed.length > 0) {
      console.error(`These were published and may not change: ${changed.join(', ')}`);
      process.exit(1);
    }
    writeFileSync(seal, `${JSON.stringify(files, null, 1)}\n`);
  }
  const next: Api = { released: before.released || process.argv.includes('--released'), names: now };
  writeFileSync(FILE, `${JSON.stringify(next, null, 1)}\n`);
  const count = (a: object, b: object) => Object.keys(a).filter((key) => !(key in b)).length;
  console.log(`${Object.keys(now).length} public names, ${count(now, before.names)} of them new${before.released ? '' : `, ${count(before.names, now)} gone`}`);
}
