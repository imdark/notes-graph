/**
 * Plans that ship with the server, to run as they are or to copy into a
 * "Plan: <name>" note and change. Each is the YAML a note would hold; the
 * spec test parses every one.
 */

export interface PlanTemplate {
  id: string;
  name: string;
  description: string;
  source: string;
}

/**
 * The planning half of a software factory: three agents that cannot change
 * a file turn a rough idea into a story and a technical spec, and the
 * person approves both before anything is built.
 */
const SOFTWARE_FACTORY = `name: Software factory
description: >-
  A researcher maps the code, a story writer and a planner turn the idea into
  a story and a spec, and you approve them before anything is built.

roles:
  researcher:
    access: read
    instructions: |
      Map the code before anyone designs or builds. You do not design the
      feature and you change no file.
      Every claim cites a file you opened, as path:line. If you did not open
      a file, do not name it.
  story-writer:
    access: read
    instructions: |
      Turn the task into a user story a person can check from outside the
      code. You change no file.
      Name no files and make no technical choices: those are the planner's.
      Number the acceptance criteria AC-1, AC-2 and so on, each as Given /
      When / Then, each checkable by a test or by looking at the screen.
      Number the edge cases EC-1 and so on: empty, too many, no permission,
      offline, two people editing at once, a slow network, a phone screen.
  planner:
    access: read
    instructions: |
      Turn the approved story into a technical blueprint the builders can
      follow without asking. You change no file.
      Every pattern you pick cites one from the research. The API contract
      has to be exact (request and response types, errors, who may call it):
      the frontend is built against it before the backend exists.

steps:
  - id: research
    role: researcher
    retries: 1
    sections:
      - Files that matter
      - Patterns to copy
      - Existing features
      - Risks
      - Questions
    instructions: |
      Write, under these headings:
      ## Files that matter
      path:line and one line each on why.
      ## Patterns to copy
      How this repo writes an endpoint or resolver, a migration, a store, a
      component and a test, with one example path for each.
      ## Existing features
      What already does part of this, so nobody builds it twice.
      ## Risks
      Migrations on large tables, shared code other features use, flaky test
      areas.
      ## Questions
      What only the person can answer.

  - id: story
    role: story-writer
    reads: [research]
    retries: 1
    sections:
      - Story
      - Acceptance criteria
      - Edge cases
      - Out of scope
      - Open questions
    instructions: |
      Write, under these headings:
      ## Story
      As a <who>, I want <what>, so that <why>.
      ## Acceptance criteria
      ## Edge cases
      ## Out of scope
      ## Open questions

  - id: spec
    role: planner
    reads: [research, story]
    retries: 1
    sections:
      - Data model
      - Migrations
      - API contract
      - File changes
      - Test plan
      - Parallel split
    instructions: |
      Write, under these headings:
      ## Data model
      Tables, columns, types, indexes, or "no change".
      ## Migrations
      One per change, named, reversible, and what happens to existing rows.
      ## API contract
      Each endpoint, query or mutation with exact request and response
      types, errors, and who may call it.
      ## File changes
      Every file to add or change, each tagged backend, frontend or e2e.
      ## Test plan
      Each AC mapped to the unit tests and the end-to-end test that prove it.
      ## Parallel split
      What backend and frontend do at once, and anything frontend needs that
      exists only after backend.

  - id: approve
    gate: user
    shows: [story, spec]
    question: The story and the spec are ready. Build it?
    options:
      Approve: continue
      Change the story: redo story
      Change the spec: redo spec
      Stop: stop
`;

export const PLAN_TEMPLATES: PlanTemplate[] = [
  {
    id: 'software-factory',
    name: 'Software factory',
    description:
      'Researcher, story writer and planner, then your approval of the story and spec.',
    source: SOFTWARE_FACTORY,
  },
];
