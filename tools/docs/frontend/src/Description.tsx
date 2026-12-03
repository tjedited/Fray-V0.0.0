import React from 'react';
import type { Doc } from './data';

/** Renders a description with links to related reference pages.
 * @param doc Documentation entry to describe.
 * @returns The description and any available cross-reference links.
 */
export function Description({doc}:{doc:Pick<Doc,'description'|'descriptionParts'>}) {
  return <p className="lead">{doc.descriptionParts
    ? doc.descriptionParts.map((part,index)=>part.target
      ? <a href={'#'+part.target} key={index}>{part.text}</a>
      : <React.Fragment key={index}>{part.text}</React.Fragment>)
    : doc.description}</p>;
}
