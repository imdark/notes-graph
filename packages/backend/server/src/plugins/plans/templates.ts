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
 * A software factory. Three agents that cannot change a file turn a rough
 * idea into a story and a technical spec; the person approves both; then
 * two builders work at once, each on its own branch and only in its own
 * part of the repo. A verifier runs the checks on the two halves together
 * and a validator walks the story's criteria; either sends a problem back
 * to the builder who owns the file. The person decides whether it ships.
 *
 * How many builders run is the planner's call, made in the spec's work
 * split: a half with nothing to build does not run, and a half with pieces
 * that touch different files gets an agent for each.
 *
 * The lanes are this repo's. Another repo sends its own when it starts a
 * run (`lanes`, from its .wf/lanes.yml).
 */
const SOFTWARE_FACTORY = `name: Software factory
description: >-
  A researcher maps the code, a story writer and a planner turn the idea into
  a story and a spec, and you approve them. Then a backend and a frontend
  builder work at once, each in its own part of the repo; a verifier and a
  validator check the result and send problems back to the builder who owns
  them; and you decide whether it ships.

lanes:
  backend:
    - packages/backend/**
    - tools/**
  frontend:
    - packages/frontend/**
    - packages/common/**
    - blocksuite/**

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
  backend-builder:
    # Edits and runs commands without asking; its lane is the limit.
    access: full
    writes: [backend]
    instructions: |
      Build the backend half of the spec: the data model, the migrations and
      the API, exactly as the API contract gives them, with their unit tests.
      Build nothing the spec does not ask for. Where the spec is wrong or
      cannot be built as written, stop and say so in your document instead of
      choosing for yourself.
      Run the tests and the typecheck for what you changed before you finish.
  frontend-builder:
    access: full
    writes: [frontend]
    instructions: |
      Build the frontend half of the spec against the API contract as it is
      written: the backend is being built at the same time and is not in
      your checkout. Call the API through one module, typed from the
      contract, so the two halves meet there.
      Build nothing the spec does not ask for. Cover every acceptance
      criterion and edge case of the story that shows on screen.
      Run the tests and the typecheck for what you changed before you finish.
  verifier:
    # Runs commands without asking, and changes no file.
    access: full
    writes: none
    instructions: |
      Check that what was built is what the spec says, and that it holds
      together. Your checkout has both halves merged. You did not build it
      and you take no builder's word: a report that says a test passes is a
      claim until you have run it.
      Run the typecheck, the lint and the tests for every package that
      changed. If you have the code_affected tool, call it with no input and
      run the tests it lists outside those packages too.
      Read the diff against the spec: the data model, each migration, and the
      API contract field by field on both sides of it.
  validator:
    access: full
    writes: none
    instructions: |
      Check the result against the story, as the person who asked for it
      would. The spec and the builders' reports are not your measure: the
      acceptance criteria and the edge cases are.
      Take each AC and each EC in turn and find the evidence for it yourself:
      a test that exercises it and that you ran, or the code path read end
      to end. No evidence is a fail.
      Look for the claims most likely to be wrong, and for the case where
      the story's main premise does not hold.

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
      - Work split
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
      ## Work split
      Who builds what. The builders work at once and do not see each other's
      code, so say for each what it builds and what it may assume of the
      other from the API contract alone.

  - id: approve
    gate: user
    shows: [story, spec]
    question: The story and the spec are ready. Build it?
    options:
      Approve: continue
      Change the story: redo story
      Change the spec: redo spec
      Stop: stop

  - id: build-backend
    role: backend-builder
    split: spec
    needs: [approve]
    reads: [story, spec]
    produces: backend-report
    retries: 1
    sections:
      - What was built
      - Checks run
      - Not done
    instructions: |
      Build the files the spec tags backend. Then write, under these headings:
      ## What was built
      Each file and what it now does.
      ## Checks run
      Each command you ran and how it ended.
      ## Not done
      Anything in the spec you left out and why, or "nothing".

  - id: build-frontend
    role: frontend-builder
    split: spec
    needs: [approve]
    reads: [story, spec]
    produces: frontend-report
    retries: 1
    sections:
      - What was built
      - Checks run
      - Not done
    instructions: |
      Build the files the spec tags frontend. Then write, under these headings:
      ## What was built
      Each file and what it now does.
      ## Checks run
      Each command you ran and how it ended.
      ## Not done
      Anything in the spec you left out and why, or "nothing".

  - id: verify
    role: verifier
    needs: [build-backend, build-frontend]
    reads: [spec, backend-report, frontend-report]
    retries: 1
    check:
      sendsBack: [build-backend, build-frontend]
      rounds: 3
    sections:
      - Checks run
      - Spec against code
    instructions: |
      Write, under these headings:
      ## Checks run
      Each command, and how it ended.
      ## Spec against code
      Each part of the spec (data model, migrations, API contract, file
      changes, test plan): built as written, or what differs.

  - id: validate
    role: validator
    needs: [verify]
    reads: [story, spec, verify, backend-report, frontend-report]
    retries: 1
    check:
      sendsBack: [build-backend, build-frontend]
      rounds: 2
    sections:
      - Acceptance criteria
      - Edge cases
      - Surviving objections
    instructions: |
      Write, under these headings:
      ## Acceptance criteria
      Each AC: pass or fail, and the evidence.
      ## Edge cases
      Each EC: pass or fail, and the evidence.
      ## Surviving objections
      What still stands, as your instructions say: the list the person reads
      before deciding to ship.

  - id: ship
    gate: user
    shows: [verify, validate]
    question: It is built, verified and validated. Ship it?
    options:
      Ship: continue
      Change the backend: redo build-backend
      Change the frontend: redo build-frontend
      Stop: stop
`;

export const PLAN_TEMPLATES: PlanTemplate[] = [
  {
    id: 'software-factory',
    name: 'Software factory',
    description:
      'Researcher, story writer and planner; your approval; two builders at once; a verifier and a validator that send problems back; your word to ship.',
    source: SOFTWARE_FACTORY,
  },
];
