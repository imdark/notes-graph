/**
 * Living answers: the automation that keeps notes whose first line is a
 * standing question answered (plugins/living-answers). The server finds the
 * notes, decides whether one is out of date and edits it; this goes through
 * them one at a time. Keep the code free of template literals and backticks:
 * it is embedded in String.raw below.
 */

export const LIVING_ANSWERS_TEMPLATE = String.raw`// A living answer is a note whose first line is a question tagged
// #living-answer, such as "What are my open commitments to Flora? #living-answer".
// Its "Answer" section is kept current from your other notes, each claim
// linking the notes it comes from. Every run looks at each such note, but
// the model is asked only when the question or a related note has changed.
// A claim whose notes were all deleted is taken out. The rest of the note is
// left alone.
const api = '/api/notes/workspaces/' + notesgraph.workspaceId + '/living-answers';

const { answers } = await notesgraph.fetch(api);
const changed = [];
const failed = [];
let asked = 0;
for (const note of answers) {
  const name = note.title || note.question;
  try {
    const r = await notesgraph.fetch(api + '/' + encodeURIComponent(note.docId) + '/refresh', { method: 'POST' });
    if (r.status === 'answered' || r.status === 'invalid') asked++;
    if (r.status === 'invalid') failed.push(name + ': the reply could not be used');
    const removed = r.removed + r.retracted;
    if (r.added || r.replaced || removed) {
      changed.push(name);
      console.log(name + ': ' + r.added + ' added, ' + r.replaced + ' changed, ' + removed + ' removed');
    } else {
      console.log(name + ': ' + r.status);
    }
  } catch (err) {
    // One note that fails doesn't keep the others from being answered.
    failed.push(name + ': ' + err.message);
    console.log(name + ' failed: ' + err.message);
  }
}
const summary = changed.length + ' of ' + answers.length + ' living answers changed, ' + asked + ' re-read, ' + failed.length + ' failed';
console.log(summary);
if (failed.length && failed.length === answers.length) throw new Error(failed[0]);
return { summary, changed, failed };
`;

export const LIVING_ANSWER_TEMPLATES = [
  {
    id: 'living-answers',
    name: 'Keep living answers current',
    description:
      'Every 15 minutes, re-answer the notes whose first line is a question tagged #living-answer from your other notes, when one of those has changed. Each claim links the notes it comes from, and goes when those notes are deleted.',
    triggers: [{ type: 'interval', minutes: 15 }],
    code: LIVING_ANSWERS_TEMPLATE,
    timeoutSeconds: 10 * 60,
  },
];
