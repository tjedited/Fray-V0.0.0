/**
 * Creates the MUI theme and component overrides backed by Fray style variables.
 * @module
 */
import { createTheme } from '@mui/material/styles';

const buttonPadding: Record<string, Record<string, string>> = {
  text: { small: '3px 8px', medium: '5px 12px', large: '7px 16px' },
  outlined: { small: '3px 8px', medium: '5px 12px', large: '7px 16px' },
  contained: { small: '3px 8px', medium: '5px 12px', large: '7px 16px' },
};

const buttonFontSize: Record<string, string> = {
  small: '11px',
  medium: '13.3333px',
  large: '16px',
};

/** MUI defaults exposed through Fray's editable basic-component CSS. */
export const frayTheme = createTheme({
  components: {
    MuiButton: {
      styleOverrides: {
        /** Resolves editable dimensions for standard MUI button variants and sizes. @param options MUI component state. @returns Button style defaults. */
        root: ({ ownerState }) => {
          const variant = ownerState.variant ?? 'text';
          const size = ownerState.size ?? 'medium';
          const padding = buttonPadding[variant]?.[size];
          const fontSize = buttonFontSize[size];
          const background = variant === 'text' ? 'transparent' : variant === 'contained'
            ? 'var(--fray-button-contained-background, #fff)' : 'var(--fray-button-background, #000)';
          const color = variant === 'contained' ? 'var(--fray-button-contained-color, #000)'
            : 'var(--fray-button-color, rgb(255 255 255 / 55%))';
          const borderColor = variant === 'outlined'
            ? 'var(--fray-button-border-color, rgb(255 255 255 / 55%))' : 'transparent';
          const hoverBackground = variant === 'text' ? 'var(--fray-button-text-hover-background, rgb(255 255 255 / 8%))' : variant === 'contained'
            ? 'var(--fray-button-contained-hover-background, #ddd)' : background;
          return {
            minWidth: ownerState.disabled
              ? `var(--fray-button-disabled-min-width, var(--fray-button-${size}-min-width, var(--fray-button-min-width, 0px)))`
              : `var(--fray-button-${size}-min-width, var(--fray-button-min-width, 0px))`,
            borderRadius: 'var(--fray-button-border-radius, 5px)',
            border: `var(--fray-button-border-width, 1px) solid ${borderColor}`,
            background,
            color,
            boxShadow: 'none',
            fontFamily: 'var(--fray-button-font-family, Arial)',
            fontWeight: 'var(--fray-button-font-weight, 400)',
            lineHeight: 'var(--fray-button-line-height, normal)',
            letterSpacing: 'var(--fray-button-letter-spacing, normal)',
            textTransform: 'var(--fray-button-text-transform, none)',
            transition: 'color .1s ease, background-color .1s ease, border-color .1s ease, opacity .15s ease',
            '&:hover': {
              background: hoverBackground,
              borderColor: variant === 'outlined' ? 'var(--fray-button-hover-border-color, #fff)' : 'transparent',
              color: variant === 'contained' ? color : 'var(--fray-button-hover-color, #fff)',
              boxShadow: 'none',
            },
            '&.Mui-disabled': {
              background,
              borderColor,
              color,
              opacity: 'var(--fray-button-disabled-opacity, 0.4)',
            },
            '&.Mui-focusVisible': {
              outline: '2px solid currentColor',
              outlineOffset: '2px',
            },
            ...(padding && { padding: `var(--fray-button-${variant}-${size}-padding, ${padding})` }),
            ...(padding && fontSize && { fontSize: `var(--fray-button-${size}-font-size, ${fontSize})` }),
          };
        },
      },
    },
  },
});
