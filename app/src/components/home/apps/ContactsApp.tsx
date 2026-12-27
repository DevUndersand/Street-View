import { useState } from 'react';
import { resolveOutfitId } from '@/characters/bible';
import { castOutfitId, withCastOutfit } from '@/characters/outfitState';
import {
  canSeeCharacterLiveLocation,
  dateForRunDay,
  formatCharacterLocationLabel,
  resolveCharacterLocation,
} from '@/characters/schedule';
import { useCastIconUrls, useCharacterOutfits } from '@/components/characters/useCharacterOutfits';
import { resolveCityTag } from '@/city/cityTag';
import type { GameSave } from '@/repositories/saveRepo';
import { displayCastName, type SnapshotCastMember } from '@/wizard/setup';
import { initialsOf } from '../hubFormat';
import styles from '../HomeScreen.module.css';
import { avatarStyle, type AppProps } from './appShared';

function ContactProfilePage({
  id,
  member,
  save,
  cityName,
  iconUrl,
  onBack,
  onMessage,
  onSave,
}: {
  id: string;
  member: SnapshotCastMember;
  save: GameSave;
  cityName: string;
  iconUrl?: string;
  onBack: () => void;
  onMessage?: () => void;
  onSave?: (next: GameSave) => Promise<void>;
}) {
  const name = resolveCityTag(displayCastName(member, id), cityName);
  const pronouns = resolveCityTag(member.pronouns.trim(), cityName);
  const birthday = resolveCityTag(member.birthday.trim(), cityName);
  const metaLine = [
    member.age !== null ? String(member.age) : null,
    pronouns,
    birthday ? `Birthday ${birthday}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const summary = resolveCityTag(member.summary.trim(), cityName);
  const canSeeLocation = canSeeCharacterLiveLocation(member);
  const liveLocationLabel = canSeeLocation
    ? formatCharacterLocationLabel(
        save,
        resolveCharacterLocation(
          save,
          id,
          dateForRunDay(save.snapshot.startDate, save.clock.day),
          save.clock.slot,
        ),
      )
    : null;
  const outfits = useCharacterOutfits(id);
  const outfitList = outfits ?? [];
  const selectedOutfit = resolveOutfitId(outfitList, castOutfitId(save, id));
  const [savingOutfit, setSavingOutfit] = useState<string | null>(null);
  const [outfitError, setOutfitError] = useState<string | null>(null);

  const chooseOutfit = async (outfitId: string): Promise<void> => {
    if (!onSave || savingOutfit) return;
    const next = withCastOutfit(save, id, outfitId);
    if (next === save) return;
    setSavingOutfit(outfitId);
    setOutfitError(null);
    try {
      await onSave(next);
    } catch {
      setOutfitError('Could not save the outfit change.');
    } finally {
      setSavingOutfit(null);
    }
  };

  return (
    <div className={styles.appScreen}>
      <div className={styles.profileEditHead}>
        <button type="button" className={styles.ghost} onClick={onBack}>
          <span aria-hidden="true">←</span> Back
        </button>
        <h4>{name}</h4>
      </div>
      <div className={`${styles.appCard} ${styles.appCardPad} ${styles.profileCard}`}>
        <span
          className={`${styles.avatar} ${styles.avatarLg}`}
          style={iconUrl ? undefined : avatarStyle(member.accentColor)}
          aria-hidden="true"
        >
          {iconUrl ? (
            <img src={iconUrl} alt="" className={styles.avatarImg} />
          ) : (
            initialsOf(name)
          )}
        </span>
        <span className={styles.profileWho}>
          <span className={styles.profileName}>{name}</span>
          {metaLine && <span className={styles.rSub}>{metaLine}</span>}
          <span className={styles.rSub}>
            {member.gaveContactInfo ? 'Contact info shared' : 'No contact info yet'}
          </span>
          {member.gaveContactInfo && onMessage && (
            <button type="button" className={styles.contactMessageLink} onClick={onMessage}>
              Send message
            </button>
          )}
        </span>
        {member.gaveContactInfo && (
          <span className={styles.rSide}>
            <span className={styles.calBadge} data-variant="meeting">
              Contact info
            </span>
          </span>
        )}
      </div>
      <div className={styles.appSectionTitle}>Summary</div>
      <div className={`${styles.appCard} ${styles.appCardPad} ${styles.contactCard}`}>
        <p className={styles.contactValue}>{summary || 'No summary yet.'}</p>
      </div>
      {liveLocationLabel && (
        <>
          <div className={styles.appSectionTitle}>Right now</div>
          <div className={`${styles.appCard} ${styles.appCardPad} ${styles.contactCard}`}>
            <p className={styles.contactValue}>{liveLocationLabel}</p>
          </div>
        </>
      )}
      {outfitList.length > 0 && (
        <>
          <div className={styles.appSectionTitle}>Outfit</div>
          <div className={`${styles.appCard} ${styles.appCardPad} ${styles.contactCard}`}>
            <div className={styles.contactOutfits} role="group" aria-label={`${name}'s outfits`}>
              {outfitList.map((outfit) => {
                const active = outfit.id === selectedOutfit;
                return (
                  <button
                    key={outfit.id}
                    type="button"
                    className={`${styles.contactOutfitBtn} ${
                      active ? styles.contactOutfitBtnActive : ''
                    }`}
                    aria-pressed={active}
                    disabled={!onSave || savingOutfit !== null}
                    onClick={() => void chooseOutfit(outfit.id)}
                  >
                    {outfit.name}
                  </button>
                );
              })}
            </div>
            {outfitError && (
              <p className={styles.profileFieldError} role="alert">
                {outfitError}
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** Contacts lists only met major characters. */
export function ContactsApp({
  save,
  cityName,
  onSave,
  onMessageContact,
}: AppProps & { onMessageContact?: (contactId: string) => void }) {
  const snapshot = save.snapshot;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const metMembers: { id: string; member: SnapshotCastMember }[] = [];
  for (const id of snapshot.castIds) {
    const member = snapshot.cast[id];
    if (member?.metProtagonist) metMembers.push({ id, member });
  }
  const iconUrls = useCastIconUrls(metMembers.map((entry) => entry.id));
  const selected = selectedId ? metMembers.find((entry) => entry.id === selectedId) : undefined;
  if (selected) {
    return (
      <ContactProfilePage
        id={selected.id}
        member={selected.member}
        save={save}
        cityName={cityName}
        iconUrl={iconUrls[selected.id]}
        onSave={onSave}
        onBack={() => setSelectedId(null)}
        onMessage={onMessageContact ? () => onMessageContact(selected.id) : undefined}
      />
    );
  }
  return (
    <div className={styles.appScreen}>
      <ul className={styles.contactList} aria-label="Contacts">
        {metMembers.length === 0 ? (
          <li className={styles.contactListEmpty}>
            <div className={styles.rTitle}>No contacts yet</div>
            <div className={styles.rSub}>People you meet out in the city will appear here.</div>
          </li>
        ) : (
          metMembers.map(({ id, member }) => {
            const name = resolveCityTag(displayCastName(member, id), cityName);
            const bio = resolveCityTag(member.bio.trim(), cityName);
            const liveLoc = canSeeCharacterLiveLocation(member)
              ? formatCharacterLocationLabel(
                  save,
                  resolveCharacterLocation(
                    save,
                    id,
                    dateForRunDay(snapshot.startDate, save.clock.day),
                    save.clock.slot,
                  ),
                )
              : null;
            const sub = [
              liveLoc ? `Now: ${liveLoc}` : null,
              member.gaveContactInfo ? 'Contact info shared' : 'No contact info yet',
              bio,
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <li key={id} className={styles.contactListItem}>
                <button
                  type="button"
                  className={styles.contactListRow}
                  aria-label={`Open ${name}'s profile`}
                  onClick={() => setSelectedId(id)}
                >
                  <span
                    className={styles.avatar}
                    style={iconUrls[id] ? undefined : avatarStyle(member.accentColor)}
                    aria-hidden="true"
                  >
                    {iconUrls[id] ? (
                      <img src={iconUrls[id]} alt="" className={styles.avatarImg} />
                    ) : (
                      initialsOf(name)
                    )}
                  </span>
                  <span className={styles.rMain}>
                    <span className={styles.rTitle}>{name}</span>
                    <span className={styles.rSub}>{sub}</span>
                  </span>
                  {member.gaveContactInfo && (
                    <span className={styles.rSide}>
                      <span className={styles.calBadge} data-variant="meeting">
                        Contact info
                      </span>
                    </span>
                  )}
                </button>
              </li>
            );
          })
        )}
      </ul>
    </div>
  );
}
