import { describe, expect, it } from 'vitest';
import { createEmptyBible } from '@/characters/bible';
import { createDefaultCity } from '@/city/city';
import { seasonForDate } from '@/city/calendarDates';
import { buildGameSave, type GameSave } from '@/repositories/saveRepo';
import { buildNewGameSnapshot, createSetupDraft, type SetupDraft } from '@/wizard/setup';
import {
  CHECK_IN_DAYS_CLOSE,
  DIRECTOR_SLOT_CAP,
  UNANSWERED_DIP_CASUAL,
  UNANSWERED_DIP_INVITE,
  acceptInviteToCalendar,
  clearPendingUnanswered,
  evaluateDirectorV1,
  explainDirectorV1,
  parseIncomingMessageInvite,
  recordDirectorPush,
  recordDirectorSceneEnd,
  resolveUnansweredOnLeaveHub,
} from './directorV1';

function makeSave(): GameSave {
  const city = createDefaultCity(1);
  city.seasonNotes = {
    spring: 'Cherry blossoms along the canal.',
    summer: 'Humid evenings and rooftop music.',
    autumn: 'Crisp air and cider stalls.',
    winter: 'Early dusk and frosted windows.',
  };
  const draft: SetupDraft = {
    ...createSetupDraft(
      city,
      ['maya_chen', 'theo_park', 'iris_vale'],
      1,
      {},
      {
        placeIds: city.places.map((place) => place.id),
        characterIds: ['maya_chen', 'theo_park', 'iris_vale'],
      },
    ),
    characters: {
      maya_chen: {
        ...createEmptyBible(),
        name: 'Maya Chen',
        age: 27,
        pronouns: 'she/her',
        bio: 'Runs the evening shift at a café in {{city}}.',
      },
      theo_park: {
        ...createEmptyBible(),
        name: 'Theo Park',
        age: 29,
        pronouns: 'he/him',
        bio: 'Fixes bikes in {{city}}.',
      },
      iris_vale: {
        ...createEmptyBible(),
        name: 'Iris Vale',
        age: 25,
        pronouns: 'she/her',
        bio: 'Works at the bookshop in {{city}}.',
      },
    },
    protagonist: {
      ...createSetupDraft(city, [], 1).protagonist,
      name: 'Wren',
      pronouns: 'she/her',
    },
  };
  const snapshot = buildNewGameSnapshot(draft, city, 1);
  snapshot.cast.maya_chen!.metProtagonist = true;
  snapshot.cast.maya_chen!.gaveContactInfo = true;
  snapshot.cast.maya_chen!.affinity = 40;
  snapshot.cast.maya_chen!.protagonistRelationship = {
    status: 'Friend',
    summary: 'Close friends.',
    details: 'Regulars at the café.',
  };
  snapshot.cast.theo_park!.metProtagonist = true;
  snapshot.cast.theo_park!.gaveContactInfo = true;
  snapshot.cast.theo_park!.affinity = 35;
  snapshot.cast.theo_park!.protagonistRelationship = {
    status: 'Friend',
    summary: 'Friendly.',
    details: 'Shared bike ride.',
  };
  // Iris has not met protagonist yet.
  snapshot.cast.iris_vale!.metProtagonist = false;
  snapshot.cast.iris_vale!.gaveContactInfo = false;
  return buildGameSave(snapshot, { id: 'save_director_test', now: 1 });
}

describe('Director V1', () => {
  it('injects only the active season note and builds a full debug trace', () => {
    const save = makeSave();
    const brief = evaluateDirectorV1(save);
    const activeSeason = seasonForDate(brief.date);
    expect(brief.season).toBe(activeSeason);
    expect(brief.seasonNote).toBe(save.snapshot.city.seasonNotes?.[activeSeason]);
    expect(brief.promptNotes).toContain('## Director Brief');
    expect(brief.promptNotes).toContain(brief.seasonNote!);
    for (const [season, note] of Object.entries(save.snapshot.city.seasonNotes ?? {})) {
      if (season !== activeSeason) {
        expect(brief.promptNotes).not.toContain(note);
      }
    }

    const trace = explainDirectorV1(save);
    expect(trace.world.seasonNoteInjected).toBe(true);
    expect(trace.guardrails.planned_event.passed).toBe(true);
    expect(trace.guardrails.slot_cap.passed).toBe(true);
    expect(trace.guardrails.no_eligible_contacts.passed).toBe(true);
    const iris = trace.contacts.find((c) => c.contactId === 'iris_vale');
    expect(iris?.passedGate).toBe(false);
    expect(iris?.gateSkipReason).toBe('not_met');
  });

  it('suppresses proactive outreach when player has a once-off event in this slot', () => {
    const save = makeSave();
    const briefBase = evaluateDirectorV1(save);
    const withEvent: GameSave = {
      ...save,
      snapshot: {
        ...save.snapshot,
        protagonist: {
          ...save.snapshot.protagonist,
          calendar: [
            {
              id: 'evt_1',
              kind: 'once',
              date: briefBase.date,
              time: save.clock.slot,
              title: 'Dentist',
              detail: '',
              summary: '',
              locationId: null,
              newLocation: true,
              attendees: ['protagonist'],
            },
          ],
        },
      },
    };
    const brief = evaluateDirectorV1(withEvent);
    expect(brief.proactiveAllowed).toBe(false);
    expect(brief.candidates).toEqual([]);
    expect(brief.debug.guardrails.planned_event.passed).toBe(false);
    expect(brief.promptNotes).toContain('Suppress proactive outreach');
  });

  it('records pushes, enforces slot cap, and blocks pending unanswered contacts', () => {
    const save = makeSave();
    const pushed = recordDirectorPush(save, [
      { contactId: 'maya_chen', messageId: 'msg_1', reason: 'friendly_chat' },
    ]);
    expect(pushed.director?.lastPushClock).toEqual(save.clock);
    expect(pushed.director?.pushesToday).toBe(1);
    expect(pushed.director?.pendingUnanswered?.maya_chen?.messageId).toBe('msg_1');

    const sameSlot = evaluateDirectorV1(pushed);
    expect(sameSlot.proactiveAllowed).toBe(false);
    expect(sameSlot.debug.guardrails.slot_cap.passed).toBe(false);

    // Next slot: Maya is still gated by pendingUnanswered.
    const nextSlot = evaluateDirectorV1({
      ...pushed,
      clock: { day: save.clock.day, slot: 'afternoon' },
    });
    const mayaTrace = nextSlot.debug.contacts.find((c) => c.contactId === 'maya_chen');
    expect(mayaTrace?.passedGate).toBe(false);
    expect(mayaTrace?.gateSkipReason).toBe('pending_unanswered');

    // Replying clears pendingUnanswered.
    const cleared = clearPendingUnanswered(pushed, 'maya_chen');
    expect(cleared.director?.pendingUnanswered).toBeUndefined();
  });

  it('prioritizes follow_up after a scene and caps selection at DIRECTOR_SLOT_CAP', () => {
    const save = makeSave();
    const withScene = recordDirectorSceneEnd(save, 'scene_1', ['maya_chen', 'theo_park'], 1);
    const brief = evaluateDirectorV1({
      ...withScene,
      clock: { day: 1, slot: 'afternoon' },
    });
    expect(brief.proactiveAllowed).toBe(true);
    expect(brief.candidates.length).toBeLessThanOrEqual(DIRECTOR_SLOT_CAP);
    expect(brief.candidates[0]?.reason).toBe('follow_up');

    // After follow_up is emitted for scene_1, it does not re-trigger for the same scene.
    const followed = recordDirectorPush(
      { ...withScene, clock: { day: 1, slot: 'afternoon' } },
      [{ contactId: 'maya_chen', messageId: 'msg_fu', reason: 'follow_up' }],
    );
    const cleared = clearPendingUnanswered(followed, 'maya_chen');
    const later = evaluateDirectorV1({
      ...cleared,
      clock: { day: 1, slot: 'evening' },
    });
    const mayaFu = later.debug.contacts
      .find((c) => c.contactId === 'maya_chen')
      ?.reasons.find((r) => r.reason === 'follow_up');
    expect(mayaFu?.qualified).toBe(false);
  });

  it('triggers check_in after silence threshold for close contacts', () => {
    const save = makeSave();
    const later = evaluateDirectorV1({
      ...save,
      clock: { day: CHECK_IN_DAYS_CLOSE + 1, slot: 'morning' },
    });
    const mayaCheckIn = later.debug.contacts
      .find((c) => c.contactId === 'maya_chen')
      ?.reasons.find((r) => r.reason === 'check_in');
    expect(mayaCheckIn?.qualified).toBe(true);
  });

  it('resolves unanswered texts on leaving Home Hub with a small affinity dip', () => {
    const save = makeSave();
    const mayaBefore = save.snapshot.cast.maya_chen!.affinity;
    const theoBefore = save.snapshot.cast.theo_park!.affinity;
    const pushed = recordDirectorPush(save, [
      {
        contactId: 'maya_chen',
        messageId: 'm1',
        reason: 'invite',
        invite: {
          date: '2026-06-05',
          time: 'evening',
          title: 'Ramen',
          locationId: null,
          newLocation: true,
        },
      },
      { contactId: 'theo_park', messageId: 'm2', reason: 'friendly_chat' },
    ]);
    const resolved = resolveUnansweredOnLeaveHub(pushed);
    expect(resolved.director?.pendingUnanswered).toBeUndefined();
    expect(resolved.snapshot.cast.maya_chen!.affinity).toBe(mayaBefore + UNANSWERED_DIP_INVITE);
    expect(resolved.snapshot.cast.theo_park!.affinity).toBe(theoBefore + UNANSWERED_DIP_CASUAL);
  });

  it('validates structured invites and commits mirrored once-off calendar events', () => {
    const save = makeSave();
    const placeId = save.snapshot.city.places.find((p) => !p.home)?.id ?? null;
    const invite = parseIncomingMessageInvite(
      {
        date: '2026-06-05',
        time: 'evening',
        title: 'Coffee in Lantern City',
        locationId: placeId,
      },
      placeId ? [placeId] : [],
      'Lantern City',
    );
    expect(invite.title).toContain('{{city}}');
    expect(invite.locationId).toBe(placeId);

    const updated = acceptInviteToCalendar(save, 'maya_chen', invite);
    const pEvents = updated.snapshot.protagonist.calendar;
    const mEvents = updated.snapshot.cast.maya_chen!.calendar;
    expect(pEvents).toHaveLength(1);
    expect(mEvents).toHaveLength(1);
    expect(pEvents[0]?.kind).toBe('once');
    expect(pEvents[0]?.title).toBe(invite.title);

    // Accepting the same invite again is idempotent.
    const dup = acceptInviteToCalendar(updated, 'maya_chen', invite);
    expect(dup.snapshot.protagonist.calendar).toHaveLength(1);
  });
});
