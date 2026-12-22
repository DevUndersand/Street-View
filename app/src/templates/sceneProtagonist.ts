/**
 * Render the protagonist context block for a scene from config/templates.json.
 *
 * The template stays human-editable in the config file; this adapter maps raw
 * stats to their status bands, derives skill levels from progress counts, and
 * supplies loop entries for discovered skills and today's calendar. The home
 * line is omitted when the scene is already at the protagonist's home, and the
 * skills list renders a fallback line when the protagonist has none yet.
 */
import { TIME_OF_DAY_LABELS } from '@/city/timeOfDay';
import type { ScenePlayerContext } from '@/scene/contextSelection';
import { skillLevelLabel, statQuality } from '@/wizard/setup';
import { MARKUP_TEMPLATES, renderMarkupTemplate, type MarkupContext } from './markupTemplates';

const TIER_LABELS: Record<string, string> = {
  bad: 'Bad',
  average: 'Average',
  decent: 'Decent',
  good: 'Good',
  excellent: 'Excellent',
  best: 'Best',
};

function statTier(value: number): string {
  return TIER_LABELS[statQuality(value)] ?? 'Bad';
}

export interface SceneProtagonistMarkupOptions {
  /** True when the scene's Current Location is the protagonist's current home. */
  homeIsCurrentLocation?: boolean;
}

export function renderSceneProtagonistMarkup(
  context: ScenePlayerContext,
  options: SceneProtagonistMarkupOptions = {},
): string {
  const protagonist = context.protagonist;
  const skills: MarkupContext[] = protagonist.skills.map((skill) => ({
    skill: {
      name: skill.name,
      level: skillLevelLabel(skill.progress),
    },
  }));
  const calendar: MarkupContext[] = context.calendar.map((entry) => ({
    time: TIME_OF_DAY_LABELS[entry.time],
    locationName: entry.locationName,
    title: entry.title,
    detail: entry.detail,
    with: entry.attendees.length > 0 ? `(with ${entry.attendees.join(', ')})` : '',
  }));
  const markupContext: MarkupContext = {
    protagonist: {
      name: protagonist.name,
      age: protagonist.age ?? '',
      pronouns: protagonist.pronouns,
      appearance: protagonist.appearance,
      bio: protagonist.bio,
    },
    fitnessTier: statTier(protagonist.stats.fitness),
    appearanceTier: statTier(protagonist.stats.appearance),
    smartsTier: statTier(protagonist.stats.smarts),
    charmTier: statTier(protagonist.stats.charm),
    cash: context.cash,
    currentHome: context.currentHome,
  };
  return renderMarkupTemplate(MARKUP_TEMPLATES.sceneProtagonist, markupContext, {
    lineLoops: [
      {
        placeholders: ['skill.name', 'skill.level'],
        items: skills,
        emptyOutput: 'No notable skills yet.',
      },
      { placeholders: ['time', 'locationName', 'title', 'detail'], items: calendar },
    ],
    omitLines: [
      (line) => line.includes('**Home:**') && options.homeIsCurrentLocation === true,
      (line) => line.includes("**Today's Schedule:**") && calendar.length === 0,
    ],
  });
}
