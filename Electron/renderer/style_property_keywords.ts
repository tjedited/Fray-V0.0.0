/**
 * Supplies single-keyword CSS values for the component property catalog.
 * @module
 */
import cssProperties from 'mdn-data/css/properties.json';
import cssSyntaxes from 'mdn-data/css/syntaxes.json';

/** Keywords that apply to an entire CSS property rather than an individual component. */
export const cssWideKeywords: readonly string[] = ['inherit', 'initial', 'unset', 'revert', 'revert-layer'];
const properties: Readonly<Record<string, { syntax: string }>> = cssProperties;
const syntaxes: Readonly<Record<string, { syntax: string }>> = cssSyntaxes;
const syntaxKeywords = new Map<string, readonly string[]>();

/**
 * Collects literal keywords from a property's MDN grammar and its referenced grammars.
 * Shared grammar definitions prevent individual property lists from drifting out of date.
 * This follows a recipe's cross-references while skipping function arguments; see {@link getStylePropertyKeywords}.
 * @param property CSS property name.
 * @returns Candidate keywords before runtime support filtering.
 */
function grammarKeywords(property: string): readonly string[] {
  const cached = syntaxKeywords.get(property);
  if (cached) return cached;
  const result = new Set<string>();
  const visited = new Set<string>();
  /**
   * Walks one syntax and its named references without revisiting cycles.
   * @param syntax CSS value definition grammar.
   */
  function collect(syntax: string): void {
     const withoutFunctions = syntax.replace(/[a-z][a-z0-9-]*\s*\((?:[^()]|\([^()]*\))*\)/gi, ' ');
     const literals = withoutFunctions.replace(/<([^>]+)>/g, (_match, reference: string) => {
      const name = reference.trim().match(/^(?:'([^']+)'|([a-z][a-z0-9-]*)(?:\s+[^()]*)?)$/i);
      const key = name?.[1] ?? name?.[2];
      const identity = `${name?.[1] ? 'property' : 'syntax'}:${key}`;
      if (key && !visited.has(identity)) {
        visited.add(identity);
        const definition = name?.[1] ? properties[key]?.syntax : syntaxes[key]?.syntax ?? properties[key]?.syntax;
        if (definition) collect(definition);
      }
      return ' ';
    });
    for (const token of literals.match(/[a-z][a-z0-9-]*/gi) ?? []) result.add(token.toLowerCase());
  }
  if (properties[property]?.syntax) collect(properties[property].syntax);
  const values = [...result];
  syntaxKeywords.set(property, values);
  return values;
}

const colorKeywords = `
  transparent currentcolor
  aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet
  brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan
  darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen
  darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey
  darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite
  forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew
  hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue
  lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon
  lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen
  linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen
  mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream
  mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod
  palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple
  rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna
  silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato
  turquoise violet wheat white whitesmoke yellow yellowgreen
  accentcolor accentcolortext activetext buttonborder buttonface buttontext canvas canvastext
  field fieldtext graytext highlight highlighttext linktext mark marktext selecteditem
  selecteditemtext visitedtext activeborder activecaption appworkspace background buttonhighlight
  buttonshadow captiontext inactiveborder inactivecaption inactivecaptiontext infobackground
  infotext menu menutext scrollbar threeddarkshadow threedface threedhighlight threedlightshadow
  threedshadow window windowframe windowtext
`.trim().split(/\s+/);

const keywords = new Map<string, string[]>();

/**
 * Adds explicitly applicable candidates to the named properties.
 * @param properties Space-separated CSS property names.
 * @param values Space-separated keyword candidates.
 */
function add(properties: string, values: string): void {
  const candidates = values.trim().split(/\s+/);
  for (const property of properties.trim().split(/\s+/)) {
    const existing = keywords.get(property) ?? [];
    existing.push(...candidates);
    keywords.set(property, existing);
  }
}

// Dimensions and spacing.
add('width height inline-size block-size min-width min-height min-inline-size min-block-size',
  'auto min-content max-content fit-content stretch');
add('max-width max-height max-inline-size max-block-size',
  'none min-content max-content fit-content stretch');
add('aspect-ratio', 'auto');
add('box-sizing', 'content-box border-box');
add('margin margin-top margin-right margin-bottom margin-left margin-inline margin-inline-start margin-inline-end margin-block margin-block-start margin-block-end', 'auto');

// Backgrounds, borders, and outlines.
add('background background-image', 'none');
add('background background-position background-position-x background-position-y', 'left center right top bottom');
add('background background-size', 'auto cover contain');
add('background background-repeat', 'repeat repeat-x repeat-y no-repeat space round');
add('background background-attachment', 'scroll fixed local');
add('background background-origin background-clip', 'border-box padding-box content-box text border-area');
add('background-blend-mode mix-blend-mode', 'normal multiply screen overlay darken lighten color-dodge color-burn hard-light soft-light difference exclusion hue saturation color luminosity plus-lighter');
add('border border-top border-right border-bottom border-left border-inline border-block border-width outline outline-width',
  'thin medium thick');
add('border border-top border-right border-bottom border-left border-inline border-block border-style outline outline-style',
  'none hidden dotted dashed solid double groove ridge inset outset auto');
add('border-image', 'none stretch repeat round space');
add('border-collapse', 'collapse separate');
add('outline outline-color', 'invert');

// Typography and text.
add('font', 'caption icon menu message-box small-caption status-bar');
add('font-family', 'serif sans-serif monospace cursive fantasy system-ui ui-serif ui-sans-serif ui-monospace ui-rounded math emoji fangsong');
add('font-size', 'xx-small x-small small medium large x-large xx-large xxx-large smaller larger math');
add('font-style', 'normal italic oblique');
add('font-weight', 'normal bold bolder lighter');
add('font-stretch', 'normal ultra-condensed extra-condensed condensed semi-condensed semi-expanded expanded extra-expanded ultra-expanded');
add('font-size-adjust', 'none from-font');
add('font-feature-settings', 'normal');
add('font-kerning', 'auto normal none');
add('font-variant', 'normal none small-caps all-small-caps petite-caps all-petite-caps unicase titling-caps common-ligatures no-common-ligatures discretionary-ligatures no-discretionary-ligatures historical-ligatures no-historical-ligatures contextual no-contextual lining-nums oldstyle-nums proportional-nums tabular-nums diagonal-fractions stacked-fractions ordinal slashed-zero historical-forms jis78 jis83 jis90 jis04 simplified traditional full-width proportional-width ruby');
add('line-height letter-spacing word-spacing', 'normal');
add('text-align', 'start end left right center justify justify-all match-parent');
add('text-decoration text-decoration-line', 'none underline overline line-through blink spelling-error grammar-error');
add('text-decoration text-decoration-style', 'solid double dotted dashed wavy');
add('text-decoration text-decoration-thickness', 'auto from-font');
add('text-overflow', 'clip ellipsis');
add('text-transform', 'none capitalize uppercase lowercase full-width full-size-kana math-auto');
add('text-wrap', 'auto wrap nowrap balance pretty stable');
add('white-space', 'normal pre nowrap pre-wrap pre-line break-spaces collapse preserve preserve-breaks preserve-spaces wrap');
add('word-break', 'normal break-all keep-all break-word auto-phrase manual');
add('word-wrap', 'normal break-word anywhere');

// Effects, positioning, and layout.
add('box-shadow text-shadow filter backdrop-filter', 'none');
add('isolation', 'auto isolate');
add('position', 'static relative absolute fixed sticky');
add('inset top right bottom left z-index', 'auto');
add('float', 'none left right inline-start inline-end');
add('clear', 'none left right both inline-start inline-end');
add('display', 'none contents block inline flow flow-root flex grid ruby list-item inline-block inline-flex inline-grid table inline-table table-row-group table-header-group table-footer-group table-row table-cell table-column-group table-column table-caption ruby-base ruby-text');
add('align-content justify-content place-content', 'normal start end center flex-start flex-end left right baseline stretch space-between space-around space-evenly');
add('align-items justify-items place-items', 'normal stretch start end center flex-start flex-end self-start self-end left right baseline legacy');
add('align-self justify-self place-self', 'auto normal stretch start end center flex-start flex-end self-start self-end left right baseline');
add('gap row-gap column-gap', 'normal');

// Transforms and masking.
add('transform perspective clip clip-path mask mask-image', 'none');
add('transform-origin perspective-origin mask-position object-position', 'left center right top bottom');
add('transform-style', 'flat preserve-3d');
add('backface-visibility', 'visible hidden');
add('clip', 'auto');
add('clip-path', 'border-box padding-box content-box margin-box fill-box stroke-box view-box');
add('mask mask-mode', 'match-source alpha luminance');
add('mask mask-repeat', 'repeat repeat-x repeat-y no-repeat space round');
add('mask mask-size', 'auto cover contain');
add('mask mask-origin mask-clip', 'border-box padding-box content-box margin-box fill-box stroke-box view-box no-clip');
add('mask mask-composite', 'add subtract intersect exclude');
add('object-fit', 'fill contain cover none scale-down');

// Transitions and animation.
add('transition transition-property', 'none all');
add('transition transition-timing-function animation animation-timing-function',
  'linear ease ease-in ease-out ease-in-out step-start step-end');
add('transition transition-behavior', 'normal allow-discrete');
add('animation animation-name', 'none');
add('animation animation-duration', 'auto');
add('animation animation-iteration-count', 'infinite');
add('animation animation-direction', 'normal reverse alternate alternate-reverse');
add('animation animation-fill-mode', 'none forwards backwards both');
add('animation animation-play-state', 'running paused');

// Interaction, scrolling, generated content, and rendering.
add('cursor', 'auto default none context-menu help pointer progress wait cell crosshair text vertical-text alias copy move no-drop not-allowed grab grabbing e-resize n-resize ne-resize nw-resize s-resize se-resize sw-resize w-resize ew-resize ns-resize nesw-resize nwse-resize col-resize row-resize all-scroll zoom-in zoom-out');
add('pointer-events', 'auto none visiblepainted visiblefill visiblestroke visible painted fill stroke bounding-box all');
add('user-select', 'auto text none contain all');
add('touch-action', 'auto none pan-x pan-left pan-right pan-y pan-up pan-down pinch-zoom manipulation');
add('caret-color accent-color', 'auto');
add('overflow overflow-x overflow-y', 'visible hidden clip scroll auto');
add('overscroll-behavior', 'auto contain none');
add('resize', 'none both horizontal vertical block inline');
add('scroll-behavior', 'auto smooth');
add('scrollbar-color scrollbar-width', 'auto');
add('scrollbar-width', 'thin none');
add('content', 'normal none open-quote close-quote no-open-quote no-close-quote');
add('quotes', 'auto none');
add('counter-reset counter-increment counter-set', 'none');
add('appearance', 'none auto base-select textfield menulist-button button checkbox listbox menulist meter progress-bar radio searchfield slider-horizontal square-button textarea');
add('contain', 'none strict content size inline-size layout style paint');
add('contain-intrinsic-size', 'none');
add('content-visibility', 'visible auto hidden');
add('will-change', 'auto scroll-position contents');
add('visibility', 'visible hidden collapse');
add('writing-mode', 'horizontal-tb vertical-rl vertical-lr sideways-rl sideways-lr');
add('direction', 'ltr rtl');
add('unicode-bidi', 'normal embed isolate bidi-override isolate-override plaintext');
add('forced-color-adjust', 'auto none preserve-parent-color');

// Grid, flexbox, multicolumn layout, and fragmentation.
add('grid grid-template grid-template-rows grid-template-columns grid-template-areas', 'none');
add('grid-template-rows grid-template-columns grid-auto-rows grid-auto-columns',
  'auto min-content max-content subgrid masonry');
add('grid-auto-flow', 'row column dense');
add('grid-area grid-row grid-column', 'auto');
add('flex', 'none auto initial');
add('flex-flow flex-direction', 'row row-reverse column column-reverse');
add('flex-flow flex-wrap', 'nowrap wrap wrap-reverse');
add('flex-basis', 'auto content min-content max-content fit-content stretch');
add('columns column-count column-width', 'auto');
add('column-rule', 'thin medium thick none hidden dotted dashed solid double groove ridge inset outset');
add('break-before break-after', 'auto avoid always all avoid-page page left right recto verso avoid-column column avoid-region region');
add('break-inside', 'auto avoid avoid-page avoid-column avoid-region');

for (const property of [
  'background', 'background-color', 'border', 'border-color', 'border-top', 'border-right',
  'border-bottom', 'border-left', 'border-inline', 'border-block', 'outline', 'outline-color',
  'color', 'text-decoration', 'text-decoration-color', 'caret-color', 'accent-color', 'column-rule',
]) {
  const existing = keywords.get(property) ?? [];
  existing.push(...colorKeywords);
  keywords.set(property, existing);
}

/**
 * Returns single-value keyword choices for a CSS property in the active Chromium runtime.
 * The five CSS-wide keywords are always returned, including for custom and unknown properties.
 * Other choices come from MDN value grammars and curated supplements, filtered with `CSS.supports`;
 * arbitrary custom identifiers, combinations, functions, and numeric values are never suggested.
 * If CSS.supports is unavailable, only the CSS-wide keywords are returned.
 * @param property CSS property name, including a custom property beginning with `--`.
 * @returns A readonly list of keyword strings, with CSS-wide keywords first.
 */
export function getStylePropertyKeywords(property: string): readonly string[] {
  const name = property.trim();
  const result: string[] = [...cssWideKeywords];
  if (!name || name.startsWith('--') || typeof CSS === 'undefined' || typeof CSS.supports !== 'function')
    return result;

  const normalized = name.toLowerCase();
  for (const value of [...(keywords.get(normalized) ?? []), ...grammarKeywords(normalized)]) {
    if (!result.includes(value) && CSS.supports(name, value)) result.push(value);
  }
  return result;
}
