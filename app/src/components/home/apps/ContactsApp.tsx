import { useState } from 'react';
import { resolveCityTag } from '@/city/cityTag';
import type { SnapshotCastMember } from '@/wizard/setup';
import { initialsOf } from '../hubFormat';
import styles from '../HomeScreen.module.css';
import { avatarStyle, type AppProps } from './appShared';

function ContactProfilePage({
  id,
  member,
  cityName,
  onBack,
  onMessage,
}: {
  id: string;
  member: SnapshotCastMember;
  cityName: string;
  onBack: () => void;
  onMessage?: () => void;
}) {
  const name = resolveCityTag(member.name.trim() || id, cityName);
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
          style={avatarStyle(member.accentColor)}
          aria-hidden="true"
        >
          {initialsOf(name)}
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
    </div>
  );
}

/** Contacts lists only met major characters. */
export function ContactsApp({
  save,
  cityName,
  onMessageContact,
}: AppProps & { onMessageContact?: (contactId: string) => void }) {
  const snapshot = save.snapshot;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const metMembers: { id: string; member: SnapshotCastMember }[] = [];
  for (const id of snapshot.castIds) {
    const member = snapshot.cast[id];
    if (member?.metProtagonist) metMembers.push({ id, member });
  }
  const selected = selectedId ? metMembers.find((entry) => entry.id === selectedId) : undefined;
  if (selected) {
    return (
      <ContactProfilePage
        id={selected.id}
        member={selected.member}
        cityName={cityName}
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
            const name = resolveCityTag(member.name.trim() || id, cityName);
            const bio = resolveCityTag(member.bio.trim(), cityName);
            const sub = [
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
                    style={avatarStyle(member.accentColor)}
                    aria-hidden="true"
                  >
                    {initialsOf(name)}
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
