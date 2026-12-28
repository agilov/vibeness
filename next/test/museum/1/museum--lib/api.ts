import { point } from '@vibeness/sdk';
export const Greeting = point.list<(name: string) => string>('museum--lib.greeting');
