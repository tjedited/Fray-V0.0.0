import React from 'react';
import MuiButton, { type ButtonProps } from '@mui/material/Button';
import MuiIconButton, { type IconButtonProps } from '@mui/material/IconButton';
import MuiCheckbox, { type CheckboxProps } from '@mui/material/Checkbox';
import MuiTextField, { type TextFieldProps } from '@mui/material/TextField';
import MuiLink, { type LinkProps } from '@mui/material/Link';
import MuiPaper, { type PaperProps } from '@mui/material/Paper';
import MuiSlider, { type SliderProps } from '@mui/material/Slider';
import MuiTypography, { type TypographyProps } from '@mui/material/Typography';
import MuiSnackbar, { type SnackbarProps } from '@mui/material/Snackbar';

/** Joins a component's stable style hook with the caller's classes. @param hook Fray class. @param className Caller classes. @returns Combined classes. */
function classes(hook: string, className?: string): string {
  return className ? `${hook} ${className}` : hook;
}

/** Renders an MUI button with Fray's style hook. @param props MUI button props. @returns The button. */
export function FrayButton(props: ButtonProps<'a'> & { href: string; component?: 'a' }): React.JSX.Element;
export function FrayButton<C extends React.ElementType = 'button'>(props: ButtonProps<C> & { component?: C }): React.JSX.Element;
export function FrayButton({ className, ...props }: ButtonProps<React.ElementType>): React.JSX.Element {
  return <MuiButton {...props} className={classes('fray-button', className)} />;
}

/** Renders an MUI icon button with Fray's style hook. @param props MUI icon button props. @returns The icon button. */
export function FrayIconButton(props: IconButtonProps<'a'> & { href: string; component?: 'a' }): React.JSX.Element;
export function FrayIconButton<C extends React.ElementType = 'button'>(props: IconButtonProps<C> & { component?: C }): React.JSX.Element;
export function FrayIconButton({ className, ...props }: IconButtonProps<React.ElementType>): React.JSX.Element {
  return <MuiIconButton {...props} className={classes('fray-icon-button', className)} />;
}

/** Renders an MUI checkbox with Fray's style hook. @param props MUI checkbox props. @returns The checkbox. */
export function FrayCheckbox({ className, ...props }: CheckboxProps): React.JSX.Element {
  return <MuiCheckbox {...props} className={classes('fray-checkbox', className)} />;
}

/** Renders an MUI text field with Fray's style hook. @param props MUI text field props. @returns The text field. */
export function FrayTextField({ className, ...props }: TextFieldProps): React.JSX.Element {
  return <MuiTextField {...props} className={classes('fray-text-field', className)} />;
}

/** Renders an MUI link with Fray's style hook. @param props MUI link props. @returns The link. */
export function FrayLink<C extends React.ElementType = 'a'>({ className, ...props }: LinkProps<C> & { component?: C }): React.JSX.Element {
  return <MuiLink {...props} className={classes('fray-link', className)} />;
}

/** Renders an MUI paper surface with Fray's style hook. @param props MUI paper props. @returns The paper surface. */
export function FrayPaper<C extends React.ElementType = 'div'>({ className, ...props }: PaperProps<C> & { component?: C }): React.JSX.Element {
  return <MuiPaper {...props} className={classes('fray-paper', className)} />;
}

/** Renders an MUI slider with Fray's style hook. @param props MUI slider props. @returns The slider. */
export function FraySlider<C extends React.ElementType = 'span', Value extends number | readonly number[] = number | number[]>({ className, ...props }: SliderProps<C, {}, Value> & { component?: C }): React.JSX.Element {
  return <MuiSlider {...props} className={classes('fray-slider', className)} />;
}

/** Renders MUI typography with Fray's style hook. @param props MUI typography props. @returns The typography element. */
export function FrayTypography<C extends React.ElementType = 'span'>({ className, ...props }: TypographyProps<C> & { component?: C }): React.JSX.Element {
  return <MuiTypography {...props} className={classes('fray-typography', className)} />;
}

/** Renders an MUI snackbar with Fray's style hook. @param props MUI snackbar props. @returns the snackbar. */
export function FraySnackbar({ className, ...props }: SnackbarProps): React.JSX.Element {
  return <MuiSnackbar {...props} className={classes('fray-snackbar', className)} />;
}
