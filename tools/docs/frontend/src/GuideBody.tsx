import React from 'react';
import Markdown from 'react-markdown';

/** Renders guide Markdown as readable paragraphs, lists, and code blocks.
 * @param body Markdown source for the section.
 * @returns Formatted guide content.
 */
export function GuideBody({body}:{body:string}) {
  return <div className="body-copy markdown-body"><Markdown skipHtml>{body}</Markdown></div>;
}
