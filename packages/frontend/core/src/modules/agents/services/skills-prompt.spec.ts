import { describe, expect, test } from 'vitest';

import { skillsSection } from './skills-prompt';

const skill = (name: string, length: number) => ({
  ref: name,
  name,
  text: name[0].repeat(length),
});

describe('skillsSection', () => {
  test('no skills, no section', () => {
    expect(skillsSection([], 1000)).toEqual({ text: '', given: [], cut: [] });
    expect(
      skillsSection([{ ref: 'a', name: 'a', text: '  ' }], 1000).given
    ).toEqual([]);
  });

  test('skills that fit go in whole, in order, under their names', () => {
    const section = skillsSection(
      [skill('alpha', 50), skill('beta', 60)],
      1000
    );
    expect(section.given).toEqual(['alpha', 'beta']);
    expect(section.cut).toEqual([]);
    expect(section.text).toContain('### Skill: alpha\n\n' + 'a'.repeat(50));
    expect(section.text).toContain('### Skill: beta\n\n' + 'b'.repeat(60));
    expect(section.text.indexOf('alpha')).toBeLessThan(
      section.text.indexOf('beta')
    );
  });

  test('a long skill is cut to its share and says so', () => {
    const section = skillsSection([skill('alpha', 5000)], 1000);
    expect(section.cut).toEqual(['alpha']);
    expect(section.text).toContain('cut to fit');
    const body = section.text.split('### Skill: alpha\n\n')[1];
    expect(body.length).toBeLessThanOrEqual(1000);
  });

  test("a short skill's unused share goes to the ones after it", () => {
    const section = skillsSection(
      [skill('alpha', 100), skill('beta', 1500)],
      2000
    );
    // alpha takes 100 of its 1000, so beta has 1900 and fits whole.
    expect(section.cut).toEqual([]);
    expect(section.text).toContain('b'.repeat(1500));
  });

  test('the bodies together stay within the budget', () => {
    const section = skillsSection(
      [skill('alpha', 9000), skill('beta', 9000), skill('gamma', 9000)],
      6000
    );
    expect(section.cut).toEqual(['alpha', 'beta', 'gamma']);
    const bodies = section.text
      .split(/### Skill: \w+\n\n/)
      .slice(1)
      .join('');
    expect(bodies.length).toBeLessThanOrEqual(6000 + 10);
  });
});
