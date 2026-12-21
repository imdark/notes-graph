/**
 * An agent's skills as a system-prompt section, for the runs that happen in
 * the tab (the on-device model, the server copilot, Research). A Claude Code
 * run gets the skill folders installed by its runner instead.
 */

/** A skill's text as the server gives it (registry/skill-text.ts). */
export interface SkillText {
  ref: string;
  name: string;
  text: string;
}

/**
 * How many characters of skills a run's prompt takes. The on-device model
 * has a context of a few thousand tokens, which the note it reads needs
 * most of; the server's model has room for whole skills.
 */
export const SKILL_BUDGET = {
  onDevice: 6_000,
  server: 60_000,
} as const;

export interface SkillsSection {
  /** The section, empty when there is nothing to add. */
  text: string;
  /** The skills that went in, by name. */
  given: string[];
  /** Those of them cut short to fit the budget. */
  cut: string[];
}

const CUT_MARK = '\n[… the rest of this skill was cut to fit]';

/**
 * The skills, in the agent's order, each given an equal share of `budget`
 * and a share one leaves unused passed on to the ones after it.
 */
export function skillsSection(
  skills: readonly SkillText[],
  budget: number
): SkillsSection {
  const usable = skills.filter(s => s.text.trim());
  if (!usable.length || budget <= 0) return { text: '', given: [], cut: [] };
  const parts: string[] = [];
  const given: string[] = [];
  const cut: string[] = [];
  let left = budget;
  usable.forEach((skill, i) => {
    const share = Math.floor(left / (usable.length - i));
    const text = skill.text.trim();
    const body =
      text.length <= share
        ? text
        : text.slice(0, Math.max(0, share - CUT_MARK.length)).trimEnd() +
          CUT_MARK;
    if (text.length > share) cut.push(skill.name);
    given.push(skill.name);
    left -= body.length;
    parts.push(`### Skill: ${skill.name}\n\n${body}`);
  });
  return {
    text: [
      '## Skills',
      'Follow these skills where they apply to the task.',
      '',
      parts.join('\n\n'),
    ].join('\n'),
    given,
    cut,
  };
}
