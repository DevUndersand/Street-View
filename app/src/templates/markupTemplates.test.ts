import { describe, expect, it } from 'vitest';
import { renderMarkupTemplate } from './markupTemplates';

describe('renderMarkupTemplate', () => {
  it('renders placeholders, ternaries, directive loops, line loops and omits blank optional fields', () => {
    const template = `[Omit any blank optional fields]

## Person: {{name}} ({{age}}, {{pronouns}}, Birthday: {{birthday}})

### Details
* **Known:** {{known ? "Yes" : "No"}}
* **Alias:** {{alias}}
* **Mood:** {{mood ? "Warm" : "Cool"}}

### Loops
[include for each thing]
* **{{label}}:** {{values[key]}}

### Other
[Resolve IDs like cast:example to names]
* **{{resolvedName}}:** {{isBig ? bigSummary : smallSummary}}

### Schedule
* **Today's Schedule:** *(omit if calendar is empty)*
  * **{{time}} — {{locationName}}:** {{title}} — {{detail}}

### Empty
* **Nothing:** {{missing}}`;

    const output = renderMarkupTemplate(
      template,
      {
        name: 'Maya Chen',
        age: '',
        pronouns: 'she/her',
        birthday: '',
        known: true,
        alias: '',
        mood: false,
        missing: '',
        values: { constellation: 'Bright', blank: '' },
      },
      {
        directiveLoops: [
          {
            directiveIncludes: 'for each thing',
            items: [
              { key: 'constellation', label: 'Constellation' },
              { key: 'blank', label: 'Blank' },
            ],
          },
          {
            directiveIncludes: 'resolve ids',
            items: [
              {
                resolvedName: 'Theo',
                isBig: false,
                bigSummary: 'Long text',
                smallSummary: 'Short text',
              },
            ],
          },
        ],
        lineLoops: [
          {
            placeholders: ['time', 'locationName', 'title', 'detail'],
            items: [
              { time: 'Morning', locationName: 'Café', title: 'Shift', detail: 'Open up.' },
              { time: 'Morning', locationName: '', title: 'Errand', detail: '' },
            ],
          },
        ],
        omitLines: [(line) => line.includes("**Today's Schedule:**") && true],
      },
    );

    expect(output).toBe(
      [
        '## Person: Maya Chen (she/her)',
        '',
        '### Details',
        '* **Known:** Yes',
        '* **Mood:** Cool',
        '',
        '### Loops',
        '* **Constellation:** Bright',
        '',
        '### Other',
        '* **Theo:** Short text',
        '',
        '### Schedule',
        '  * **Morning — Café:** Shift — Open up.',
        '  * **Morning:** Errand',
      ].join('\n'),
    );
    expect(output).not.toContain('[Omit');
    expect(output).not.toContain('[include');
    expect(output).not.toContain('\uE000');
  });

  it('drops the schedule block when omitted by a line omit rule and when there are no items', () => {
    const template = `### Schedule
* **Today's Schedule:** *(omit if calendar is empty)*
  * **{{time}} — {{locationName}}:** {{title}} — {{detail}}

### After
Kept.`;
    const output = renderMarkupTemplate(
      template,
      {},
      {
        lineLoops: [{ placeholders: ['time', 'title'], items: [] }],
        omitLines: [(line) => line.includes("**Today's Schedule:**")],
      },
    );
    expect(output).toBe('### After\nKept.');
  });

  it('supports bracket and quoted lookups plus false ternary branches', () => {
    const output = renderMarkupTemplate(
      '{{flag ? "yes" : "no"}} {{map[key]}} {{map["quoted key"]}} {{nested.value}}',
      {
        flag: false,
        key: 'chosen',
        map: { chosen: 'A', 'quoted key': 'B' },
        nested: { value: 3 },
      },
    );
    expect(output).toBe('no A B 3');
  });
});
