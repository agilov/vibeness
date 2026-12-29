/** What features of a project use of the design system. `test/package-types.ts` checks that it is like this. */
import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, ReactElement, ReactNode, TextareaHTMLAttributes } from 'react';

export declare function cn(...classes: Array<string | false | null | undefined>): string;
export declare function Button(props: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive' | 'link'; size?: 'sm' | 'md' | 'lg' | 'icon'; loading?: boolean }): ReactElement;
export declare function Badge(props: HTMLAttributes<HTMLSpanElement> & { variant?: 'default' | 'accent' | 'outline' | 'success' | 'warning' | 'danger' }): ReactElement;
export declare function Input(props: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }): ReactElement;
export declare function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>): ReactElement;
export declare function Switch(props: { checked: boolean; onCheckedChange: (checked: boolean) => void; disabled?: boolean; className?: string; 'aria-label'?: string }): ReactElement;
export declare function Checkbox(props: { checked: boolean; onCheckedChange: (checked: boolean) => void; disabled?: boolean; label?: ReactNode; className?: string }): ReactElement;
export declare function RadioGroup(props: { value: string; onValueChange: (value: string) => void; options: Array<{ value: string; label: string; description?: string }>; className?: string }): ReactElement;
export declare function Slider(props: { value: number; onValueChange: (value: number) => void; min?: number; max?: number; step?: number; className?: string; 'aria-label'?: string }): ReactElement;
export declare function Select(props: { value: string; onValueChange: (value: string) => void; options: Array<{ value: string; label: string }>; placeholder?: string; className?: string }): ReactElement;
export declare function Alert(props: { variant?: 'default' | 'success' | 'warning' | 'danger'; title: string; children?: ReactNode }): ReactElement;
export declare function Progress(props: { value: number; label?: string }): ReactElement;
export declare function Separator(props: { orientation?: 'horizontal' | 'vertical'; className?: string }): ReactElement;
