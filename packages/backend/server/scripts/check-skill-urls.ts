import { SKILL_CATALOG } from '../src/plugins/registry/agent-profiles';
import { brokenSkillUrls } from '../src/plugins/registry/skill-urls';

const broken = await brokenSkillUrls(SKILL_CATALOG);
if (broken.length) {
  console.error(
    `${broken.length} of ${SKILL_CATALOG.length} skill URLs don't answer:\n${broken.join('\n')}`
  );
  process.exitCode = 1;
} else {
  console.log(`All ${SKILL_CATALOG.length} skill URLs answer.`);
}
