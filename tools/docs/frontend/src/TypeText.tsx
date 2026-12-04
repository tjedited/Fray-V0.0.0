import React from 'react';
import { createPortal } from 'react-dom';
import { searchableDocs, type TypePart } from './data';

/** Renders the existing signature highlighting without changing its text.
 * @param text Signature text to highlight.
 * @returns Highlighted signature fragments.
 */
function Highlight({text}:{text:string}) {
  return <>{text.split(/(\b(?:const|Frame|Header|Payload|void|return|int)\b|\bbuildFrame\b)/g).map((part,index)=><span key={index} className={/^(const|Frame|Header|Payload|void|return|int)$/.test(part)?'keyword':part==='buildFrame'?'symbol':undefined}>{part}</span>)}</>;
}

/** Displays a type definition after a hover or keyboard focus.
 * @param part Resolved type text and its documentation target or standard definition.
 * @returns An inline trigger and its viewport-positioned definition.
 */
function TypeTrigger({part}:{part:TypePart}) {
  const target=part.target ? searchableDocs.find(doc=>doc.id===part.target) : undefined;
  const [open,setOpen]=React.useState(false);
  const [position,setPosition]=React.useState<{left:number;top:number}|null>(null);
  const trigger=React.useRef<HTMLButtonElement>(null);
  const panel=React.useRef<HTMLDivElement>(null);
  const link=React.useRef<HTMLAnchorElement>(null);
  const showTimer=React.useRef<number|undefined>(undefined);
  const hideTimer=React.useRef<number|undefined>(undefined);
  const id=React.useId();
  /** Cancels pending hover and dismissal timers. */
  const cancelTimers=()=>{window.clearTimeout(showTimer.current);window.clearTimeout(hideTimer.current);};
  /** Opens the definition after the hover delay. */
  const showLater=()=>{cancelTimers();showTimer.current=window.setTimeout(()=>setOpen(true),2000);};
  /** Allows the pointer time to move between the trigger and the definition. */
  const hideLater=()=>{cancelTimers();hideTimer.current=window.setTimeout(()=>setOpen(false),200);};
  React.useEffect(()=>()=>cancelTimers(),[]);
  React.useEffect(()=>{
    if(!open) {setPosition(null);return;}
    /** Keeps the definition within the viewport while its trigger moves. */
    const reposition=()=>{
      if(!trigger.current||!panel.current)return;
      const anchor=trigger.current.getBoundingClientRect();
      const box=panel.current.getBoundingClientRect();
      const left=Math.max(8,Math.min(anchor.left,window.innerWidth-box.width-8));
      const below=anchor.bottom+6;
      const desired=below+box.height<=window.innerHeight-8?below:anchor.top-box.height-6;
      const top=Math.max(8,Math.min(desired,window.innerHeight-box.height-8));
      setPosition({left,top});
    };
    /** Closes the definition and restores focus when Escape is pressed.
     * @param event Keyboard event to inspect.
     */
    const escape=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){
        cancelTimers();
        if(panel.current?.contains(document.activeElement))trigger.current?.focus();
        setOpen(false);
      }
    };
    reposition();
    window.addEventListener('resize',reposition);
    window.addEventListener('scroll',reposition,true);
    window.addEventListener('keydown',escape);
    return ()=>{window.removeEventListener('resize',reposition);window.removeEventListener('scroll',reposition,true);window.removeEventListener('keydown',escape);};
  },[open]);
  const definition=target?.signature || (target ? `${target.kind?.split(' · ')[1] || 'type'} ${target.title}` : part.declaration);
  return <><button ref={trigger} type="button" className={'type-trigger'+(/^(Header|void)$/.test(part.text)?' keyword':'')} aria-haspopup="dialog" aria-expanded={open} aria-controls={open?id:undefined}
    onMouseEnter={showLater} onMouseLeave={hideLater}
    onFocus={()=>{cancelTimers();setOpen(true);}} onBlur={event=>{if(!panel.current?.contains(event.relatedTarget))hideLater();}}
    onClick={()=>{cancelTimers();setOpen(true);}}
    onKeyDown={event=>{if((event.key==='Enter'||event.key===' '||event.key==='ArrowDown')&&target){event.preventDefault();cancelTimers();setOpen(true);requestAnimationFrame(()=>link.current?.focus());}}}
  >{part.text}</button>{open&&createPortal(<div ref={panel} id={id} role="dialog" aria-label={`Definition of ${part.text}`} className="type-popover" style={{left:position?.left,top:position?.top,visibility:position?'visible':'hidden'}}
    onMouseEnter={cancelTimers} onMouseLeave={hideLater}
    onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget)&&event.relatedTarget!==trigger.current)hideLater();}}>
    <strong>{part.text}</strong>{definition&&<code>{definition}</code>}
    {(target?.description || part.definition)&&<p>{target?.description || part.definition}</p>}
    {target&&<a ref={link} href={'#'+target.id} onClick={()=>setOpen(false)}>Open reference &rarr;</a>}
  </div>,document.body)}</>;
}

/** Renders a type-bearing string with hover targets while preserving its exact text.
 * @param text Original text, used when no resolved parts exist.
 * @param parts Source-grounded type and plain-text fragments.
 * @param highlight Whether to apply signature syntax highlighting.
 * @returns The original text with interactive type tokens.
 */
export function TypeText({text,parts,highlight=false}:{text:string;parts?:TypePart[];highlight?:boolean}) {
  return <>{(parts||[{text}]).map((part,index)=>part.target||part.definition||part.declaration?<TypeTrigger key={`${index}:${part.text}:${part.target||part.definition||part.declaration}`} part={part}/>:highlight?<Highlight key={index} text={part.text}/>:<React.Fragment key={index}>{part.text}</React.Fragment>)}</>;
}
