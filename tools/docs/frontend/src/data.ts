import { generatedDocs } from './generated';
import { projectFeatures } from './project_features';
export type Section = { title: string; body: string; code?: string; language?: string; format?: 'markdown' };
export type TypePart = { text: string; target?: string; definition?: string; declaration?: string };
export type Parameter = { name: string; type: string; detail: string; typeParts?: TypePart[] };
export type Member = { id: string; title: string; description: string; descriptionParts?: { text: string; target?: string }[]; sections?: Section[]; kind?: string; signature?: string; signatureParts?: TypePart[]; parameters?: Parameter[]; links?: string[]; source?: string; legacy?: string };
export type Doc = { id: string; title: string; category: string; icon: string; description: string; descriptionParts?: { text: string; target?: string }[]; sections: Section[]; kind?: string; signature?: string; signatureParts?: TypePart[]; parameters?: Parameter[]; members?: Member[]; parent?: string; links?: string[]; source?: string; legacy?: string; language?: string };
// Design fixtures, not extracted API documentation. Replace with generator adapters later.
export const sampleDocs: Doc[] = [
 {id:'overview',title:'Introduction',category:'Getting started',icon:'book',description:'A foundation for extensible creative software.',sections:[]},
 {id:'architecture',title:'Architecture',category:'Getting started',icon:'layers',description:'Explore the process boundaries and responsibilities that form Fray.',sections:[{title:'Process boundaries',body:'The architecture separates native application services from the desktop shell and the renderer. This sample describes the intended structure, not a verified implementation.'},{title:'Communication',body:'The Engine communicates with Electron Main over local TCP. Electron Main communicates with the Renderer through an IPC boundary.'},{title:'State ownership',body:'Application state belongs to the Engine. The interface presents and requests changes to that state.'}]},
 {id:'development',title:'Core Features',category:'Getting started',icon:'terminal',description:'Explore what Fray can do today, from application and project management to its workspace tools.',sections:[{title:'About these guides',body:'These guides describe features that are already available in Fray.\n\nFor planned and remaining work, see [Project State](#state).',format:'markdown'}],links:['application-management','project-management','panel-layout-system','console','style-theme-editor']},
 {id:'application-management',title:'Application Management',category:'Getting started',icon:'window',description:'Manage Fray’s startup, application preferences, session and shutdown.',parent:'development',sections:[]},
 {id:'project-management',title:'Project Management',category:'Getting started',icon:'database',description:'Create, open and manage projects and their files.',parent:'development',sections:[]},
 {id:'panel-layout-system',title:'Panel Layout System',category:'Getting started',icon:'layers',description:'Arrange panels in fixed and canvas workspaces.',parent:'development',sections:[]},
 {id:'console',title:'Console',category:'Getting started',icon:'terminal',description:'Review application activity, project logs and notifications.',parent:'development',sections:[]},
 {id:'style-theme-editor',title:'Style & Theme Editor',category:'Getting started',icon:'blocks',description:'Preview and customize application button styles.',parent:'development',sections:[]},
 {id:'engine',title:'Engine',category:'Reference',icon:'cpu',description:'Native services, state and process coordination.',sections:[{title:'Responsibilities',body:'The C++ Engine owns application state and coordinates native services.'},{title:'Networking',body:'The messaging layer provides a boundary between processes. Browse the illustrative frame reference for a proposed presentation of an API entry.'}]},
 {id:'build-frame',title:'buildFrame()',category:'Reference',icon:'code',kind:'Function · C++ · illustrative',description:'Construct a serialized message frame for transmission between processes.',signature:'Frame buildFrame(\n    const Header& header,\n    const Payload& payload\n);',parameters:[{name:'header',type:'const Header&',detail:'Metadata for the message.'},{name:'payload',type:'const Payload&',detail:'Message content to serialize.'}],sections:[{title:'Return value',body:'A serialized frame. The signature and return type shown here are design fixtures, not verified source definitions.'},{title:'Frame layout',body:'A fixed-size prefix is followed by a variable-length header and payload. The 23-byte prefix reflects the previously discussed design.'}]},
 {id:'main',title:'Electron Main',category:'Reference',icon:'layers',description:'The desktop application’s process and window boundary.',sections:[{title:'Responsibilities',body:'Electron Main coordinates the desktop shell and communication between the Engine and Renderer.'},{title:'Lifecycle',body:'Readiness, liveness and shutdown are distinct concerns. Detailed implementation references will be generated from the source.'}]},
 {id:'renderer',title:'Renderer',category:'Reference',icon:'window',description:'The interface and frontend plugin environment.',sections:[{title:'Interface',body:'The Renderer hosts the visual interface, panels and frontend extension points.'},{title:'Security boundary',body:'The intended architecture keeps native access behind explicit process interfaces.'}]},
 {id:'plugins',title:'Plugins',category:'Reference',icon:'blocks',description:'A planned extension model for native and frontend capabilities.',sections:[{title:'Native extensions',body:'Separate native plugin host processes are intended to isolate failures from the Engine.'},{title:'Frontend extensions',body:'Frontend plugins are intended to compose into the renderer’s shared interface and theme.'}]},
 {id:'protocol',title:'IPC Protocol',category:'Reference',icon:'network',description:'The message contracts between Fray processes.',sections:[{title:'Message framing',body:'The proposed frame contains a prefix, a serialized header and a payload.'},{title:'Readiness and health',body:'Readiness handshakes, heartbeat messages and functional health checks serve different purposes.'}]},
 {id:'state',title:'Project state',category:'Reference',icon:'database',description:'Application state and project persistence.',sections:[{title:'Persistence',body:'The design uses SQLite for state persistence and a .fry project container for project data.'},{title:'State ownership',body:'The Engine is the intended single source of truth for application state.'}]},
 {id:'tests',title:'Tests',category:'Reference',icon:'check',description:'A future unified index of the generated test reference.',sections:[{title:'Test index',body:'The existing build creates a test index. The next integration phase will populate this page from that data rather than hand-written fixtures.'}]}
];

export const isGenerated = generatedDocs.length > 0;
export const docs: Doc[] = (isGenerated ? generatedDocs : sampleDocs).map(doc => doc.id === 'state' ? {
  ...doc,
  description: 'A feature checklist covering Fray’s implemented capabilities and remaining work.',
  descriptionParts: undefined,
  sections: projectFeatures.map(group => ({title: group.title, body: group.features.map(feature => feature.title).join(' ')})),
} : doc);
export const membersById = new Map(docs.flatMap(doc => (doc.members || []).map(member => [member.id, {doc, member}] as const)));
export const searchableDocs: Doc[] = docs.flatMap(doc => [
  doc,
  ...(doc.members || []).map(member => ({...member, sections:member.sections || [], category:doc.category, icon:'code', parent:doc.id, language:doc.language})),
]);
