import { useState } from 'react';
import {
  canSeeCharacterLiveLocation,
  charactersAtLocation,
  dateForRunDay,
} from '@/characters/schedule';
import { resolveCityTag } from '@/city/cityTag';
import { displayCastName } from '@/wizard/setup';
import { formatMoney } from '@/lib/format';
import { HubIcon } from '../HubIcon';
import { formatDayDate, rentDueDate } from '../hubFormat';
import styles from '../HomeScreen.module.css';
import type { AppProps } from './appShared';

/** Locations list: only places the protagonist has discovered appear. */
export function LocationsApp({ save, cityName }: AppProps) {
  const snapshot = save.snapshot;
  const places = snapshot.city.places.filter((place) => place.discovered);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = selectedId ? (places.find((place) => place.id === selectedId) ?? null) : null;
  const rentDueShort = formatDayDate(rentDueDate(snapshot.startDate, save.clock.day));

  if (selected) {
    const selectedName = resolveCityTag(
      selected.name.trim() || (selected.home ? 'Apartment' : 'Place'),
      cityName,
    );
    const selectedDescription = resolveCityTag(selected.description.trim(), cityName);
    const rentLine = selected.home ? `Rent ${formatMoney(snapshot.rent)} due ${rentDueShort}.` : '';
    const todayDate = dateForRunDay(snapshot.startDate, save.clock.day);
    const hereNow = charactersAtLocation(save, selected.id, todayDate, save.clock.slot).filter(
      ({ member }) => member.metProtagonist && canSeeCharacterLiveLocation(member),
    );
    return (
      <div className={`${styles.appScreen} ${styles.locationsScreen}`}>
        <div className={styles.profileEditHead}>
          <button type="button" className={styles.ghost} onClick={() => setSelectedId(null)}>
            <span aria-hidden="true">←</span> Back
          </button>
          <h4>{selectedName}</h4>
        </div>
        <div className={styles.locationsDetail}>
          {rentLine && <p>{rentLine}</p>}
          {selectedDescription && <p>{selectedDescription}</p>}
          {hereNow.length > 0 && (
            <>
              <div className={styles.appSectionTitle}>Here right now</div>
              <ul>
                {hereNow.map(({ characterId, member }) => (
                  <li key={characterId}>
                    {resolveCityTag(displayCastName(member, characterId), cityName)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={`${styles.appScreen} ${styles.locationsScreen}`}>
      <ul
        className={`${styles.contactList} ${styles.locationsList}`}
        aria-label="Discovered locations"
      >
        {places.length === 0 ? (
          <li className={styles.contactListEmpty}>
            <div className={styles.rTitle}>No locations yet</div>
            <div className={styles.rSub}>Places you discover will appear here.</div>
          </li>
        ) : (
          places.map((place) => {
            const name = resolveCityTag(
              place.name.trim() || (place.home ? 'Apartment' : 'Place'),
              cityName,
            );
            const summary = resolveCityTag(place.summary.trim(), cityName);
            return (
              <li key={place.id} className={styles.contactListItem}>
                <button
                  type="button"
                  className={styles.contactListRow}
                  aria-label={`Open location details for ${name}`}
                  onClick={() => setSelectedId(place.id)}
                >
                  <span className={styles.rMain}>
                    <span className={styles.rTitle}>{name}</span>
                    {summary && <span className={styles.rSub}>{summary}</span>}
                  </span>
                  <span
                    className={`${styles.rSide} ${styles.placeKind}`}
                    role="img"
                    aria-label={place.home ? 'Home' : 'Destination'}
                    title={place.home ? 'Home' : 'Destination'}
                  >
                    <HubIcon name={place.home ? 'home' : 'locations'} size={15} />
                  </span>
                </button>
              </li>
            );
          })
        )}
      </ul>
    </div>
  );
}
