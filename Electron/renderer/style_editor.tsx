/**
 * Renders the Style Editor's native component variant workbenches.
 * @module
 */
import React, { useLayoutEffect, useRef, useState } from 'react';
import { NativeComponentEditor } from './native_component_editor';
import type { ComponentKind } from './component_variant_hub';

/**
 * Opens native component variant management in the Style Editor.
 * Each opened workbench stays mounted so incomplete drafts survive component switches,
 * like keeping multiple notebooks open. See {@link NativeComponentEditor} for its controls.
 * @returns The Style Editor.
 */
export function StyleEditorFront(): React.JSX.Element {
  const [component, setComponent] = useState<ComponentKind>('button');
  const host = useRef<HTMLDivElement>(null);
  const restoreSelectorFocus = useRef(false);
  const [iconButtonOpened, setIconButtonOpened] = useState(false);
  const [textOpened, setTextOpened] = useState(false);
  const [containerOpened, setContainerOpened] = useState(false);
  const [panelOpened, setPanelOpened] = useState(false);
  const [statusIconOpened, setStatusIconOpened] = useState(false);
  const [statusIconMenuOpened, setStatusIconMenuOpened] = useState(false);
  const [processIndicatorOpened, setProcessIndicatorOpened] = useState(false);
  const [linkOpened, setLinkOpened] = useState(false);
  const [textFieldOpened, setTextFieldOpened] = useState(false);
  const [colorFieldOpened, setColorFieldOpened] = useState(false);
  const [dropdownOpened, setDropdownOpened] = useState(false);
  const [autocompleteOpened, setAutocompleteOpened] = useState(false);
  const [accordionOpened, setAccordionOpened] = useState(false);
  const [scrollableTextOpened, setScrollableTextOpened] = useState(false);
  const [sliderOpened, setSliderOpened] = useState(false);

  useLayoutEffect(() => {
    if (!restoreSelectorFocus.current) return;
    restoreSelectorFocus.current = false;
    host.current?.querySelector<HTMLButtonElement>('[data-component-editor]:not([hidden]) [aria-label="Style component"]')?.focus();
  }, [component]);

  /**
   * Selects a component while keeping each opened editor's drafts mounted.
   * Users can return to incomplete CSS without losing their work.
   * This changes workbenches without clearing their notebooks; see {@link NativeComponentEditor}.
   * @param next Component to edit.
   */
  function selectComponent(next: ComponentKind): void {
    if (next !== component) restoreSelectorFocus.current = true;
    if (next === 'icon-button') setIconButtonOpened(true);
    if (next === 'text') setTextOpened(true);
    if (next === 'container') setContainerOpened(true);
    if (next === 'panel') setPanelOpened(true);
    if (next === 'status-icon') setStatusIconOpened(true);
    if (next === 'status-icon-menu') setStatusIconMenuOpened(true);
    if (next === 'process-indicator') setProcessIndicatorOpened(true);
    if (next === 'link') setLinkOpened(true);
    if (next === 'text-field') setTextFieldOpened(true);
    if (next === 'color-field') setColorFieldOpened(true);
    if (next === 'dropdown') setDropdownOpened(true);
    if (next === 'autocomplete') setAutocompleteOpened(true);
    if (next === 'accordion') setAccordionOpened(true);
    if (next === 'scrollable-text') setScrollableTextOpened(true);
    if (next === 'slider') setSliderOpened(true);
    setComponent(next);
  }
  return (
    <div className="style-editor-host" ref={host}>
      <div className="style-editor-page" data-component-editor="button" hidden={component !== 'button'}>
        <NativeComponentEditor component="button" onComponentChange={selectComponent} />
      </div>
      {iconButtonOpened && <div className="style-editor-page" data-component-editor="icon-button" hidden={component !== 'icon-button'}>
        <NativeComponentEditor component="icon-button" onComponentChange={selectComponent} />
      </div>}
      {textOpened && <div className="style-editor-page" data-component-editor="text" hidden={component !== 'text'}>
        <NativeComponentEditor component="text" onComponentChange={selectComponent} />
      </div>}
      {containerOpened && <div className="style-editor-page" data-component-editor="container" hidden={component !== 'container'}>
        <NativeComponentEditor component="container" onComponentChange={selectComponent} />
      </div>}
      {panelOpened && <div className="style-editor-page" data-component-editor="panel" hidden={component !== 'panel'}>
        <NativeComponentEditor component="panel" onComponentChange={selectComponent} />
      </div>}
      {statusIconOpened && <div className="style-editor-page" data-component-editor="status-icon" hidden={component !== 'status-icon'}>
        <NativeComponentEditor component="status-icon" onComponentChange={selectComponent} />
      </div>}
      {statusIconMenuOpened && <div className="style-editor-page" data-component-editor="status-icon-menu" hidden={component !== 'status-icon-menu'}>
        <NativeComponentEditor component="status-icon-menu" onComponentChange={selectComponent} />
      </div>}
      {processIndicatorOpened && <div className="style-editor-page" data-component-editor="process-indicator" hidden={component !== 'process-indicator'}>
        <NativeComponentEditor component="process-indicator" onComponentChange={selectComponent} />
      </div>}
      {linkOpened && <div className="style-editor-page" data-component-editor="link" hidden={component !== 'link'}>
        <NativeComponentEditor component="link" onComponentChange={selectComponent} />
      </div>}
      {textFieldOpened && <div className="style-editor-page" data-component-editor="text-field" hidden={component !== 'text-field'}>
        <NativeComponentEditor component="text-field" onComponentChange={selectComponent} />
      </div>}
      {colorFieldOpened && <div className="style-editor-page" data-component-editor="color-field" hidden={component !== 'color-field'}>
        <NativeComponentEditor component="color-field" onComponentChange={selectComponent} />
      </div>}
      {dropdownOpened && <div className="style-editor-page" data-component-editor="dropdown" hidden={component !== 'dropdown'}>
        <NativeComponentEditor component="dropdown" onComponentChange={selectComponent} />
      </div>}
      {autocompleteOpened && <div className="style-editor-page" data-component-editor="autocomplete" hidden={component !== 'autocomplete'}>
        <NativeComponentEditor component="autocomplete" onComponentChange={selectComponent} />
      </div>}
      {accordionOpened && <div className="style-editor-page" data-component-editor="accordion" hidden={component !== 'accordion'}>
        <NativeComponentEditor component="accordion" onComponentChange={selectComponent} />
      </div>}
      {scrollableTextOpened && <div className="style-editor-page" data-component-editor="scrollable-text" hidden={component !== 'scrollable-text'}>
        <NativeComponentEditor component="scrollable-text" onComponentChange={selectComponent} />
      </div>}
      {sliderOpened && <div className="style-editor-page" data-component-editor="slider" hidden={component !== 'slider'}>
        <NativeComponentEditor component="slider" onComponentChange={selectComponent} />
      </div>}
    </div>
  );
}
