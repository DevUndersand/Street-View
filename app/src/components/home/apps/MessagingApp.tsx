import { useEffect, useRef, useState, type FormEvent } from 'react';
import { requestErrorMessage } from '@/ai/modelRequest';
import { resolveCityTag } from '@/city/cityTag';
import { TIME_OF_DAY_LABELS } from '@/city/timeOfDay';
import {
  acceptInviteToCalendar,
  clearPendingUnanswered,
  type IncomingMessageInvite,
} from '@/director/directorV1';
import { activeConnection, isConnectionConfigured } from '@/engine/connections';
import { requestMessageReply } from '@/messaging/messageReply';
import {
  appendPhoneMessage,
  createPhoneMessageId,
  getThreadMessages,
  markThreadRead,
  MESSAGE_TEXT_MAX,
  updatePhoneMessage,
  type PhoneMessage,
} from '@/messaging/messages';
import type { GameSave } from '@/repositories/saveRepo';
import { useSettings } from '@/store/settingsStore';
import type { SnapshotCastMember } from '@/wizard/setup';
import { useCastIconUrls } from '@/components/characters/useCharacterOutfits';
import { initialsOf } from '../hubFormat';
import styles from '../HomeScreen.module.css';
import { avatarStyle, type AppProps } from './appShared';

/** Messaging shows threads for met contacts whose contact info has been shared. */
export function MessagingApp({
  save,
  cityName,
  onSave,
  targetContactId,
  onClearTarget,
}: AppProps & {
  targetContactId?: string | null;
  onClearTarget?: () => void;
}) {
  const snapshot = save.snapshot;
  const knownContacts: { id: string; member: SnapshotCastMember }[] = [];
  for (const id of snapshot.castIds) {
    const member = snapshot.cast[id];
    if (member?.metProtagonist && member.gaveContactInfo) knownContacts.push({ id, member });
  }
  const [selectedId, setSelectedId] = useState<string | null>(targetContactId ?? null);
  const saveRef = useRef(save);
  const onSaveRef = useRef(onSave);
  const mountedRef = useRef(true);
  const chatLogRef = useRef<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const iconUrls = useCastIconUrls(save.snapshot.castIds);

  useEffect(() => {
    setSelectedId(targetContactId ?? null);
  }, [targetContactId]);
  useEffect(() => {
    saveRef.current = save;
  }, [save]);
  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    setDraft('');
    setFormError(null);
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    const current = saveRef.current;
    const next = markThreadRead(current, selectedId);
    if (next === current) return;
    const handler = onSaveRef.current;
    if (!handler) return;
    saveRef.current = next;
    void handler(next).catch(() => undefined);
  }, [selectedId, save]);

  const selected = selectedId ? knownContacts.find((entry) => entry.id === selectedId) : undefined;
  const selectedMessageCount = selected ? getThreadMessages(save, selected.id).length : 0;

  useEffect(() => {
    const node = chatLogRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [selectedId, selectedMessageCount]);

  const persist = async (next: GameSave): Promise<boolean> => {
    const handler = onSaveRef.current;
    if (!handler) return false;
    try {
      await handler(next);
      saveRef.current = next;
      return true;
    } catch {
      return false;
    }
  };

  const runReply = async (
    contactId: string,
    baseSave: GameSave,
    messageId: string,
  ): Promise<void> => {
    if (mountedRef.current) {
      setSending(true);
      setFormError(null);
    }
    try {
      const settings = useSettings.getState().settings;
      const connection = activeConnection(settings);
      if (!connection || !isConnectionConfigured(connection)) {
        throw new Error(
          'No story engine is connected. Connect a provider in Settings, then try again.',
        );
      }
      const result = await requestMessageReply({
        connection,
        settings,
        signal: new AbortController().signal,
        save: baseSave,
        contactId,
        upToMessageId: messageId,
        cityName,
        nsfw: settings.nsfw,
      });
      const latest = saveRef.current;
      const stillPending = getThreadMessages(latest, contactId).some(
        (message) => message.id === messageId && message.replyState === 'pending',
      );
      if (!stillPending) return;
      let next = updatePhoneMessage(latest, contactId, messageId, {
        replyState: 'replied',
        replyError: undefined,
      });
      const replyDay = latest.clock.day;
      const replySlot = latest.clock.slot;
      const takenIds = new Set(getThreadMessages(next, contactId).map((message) => message.id));
      const replyMessages = result.response.messages;
      for (let i = 0; i < replyMessages.length; i += 1) {
        const replyText = replyMessages[i]!;
        const replyId = createPhoneMessageId(takenIds, replyDay, replySlot);
        takenIds.add(replyId);
        const isLast = i === replyMessages.length - 1;
        next = appendPhoneMessage(next, contactId, {
          id: replyId,
          from: 'contact',
          text: replyText,
          day: replyDay,
          slot: replySlot,
          ...(isLast && result.response.invite ? { invite: result.response.invite } : null),
        });
      }
      await persist(next);
    } catch (caught) {
      const message = requestErrorMessage(caught, 'Could not get a reply.');
      const latest = saveRef.current;
      const stillPending = getThreadMessages(latest, contactId).some(
        (entry) => entry.id === messageId && entry.replyState === 'pending',
      );
      if (stillPending) {
        const failed = updatePhoneMessage(latest, contactId, messageId, {
          replyState: 'failed',
          replyError: message,
        });
        await persist(failed);
      }
    } finally {
      if (mountedRef.current) setSending(false);
    }
  };

  const handleSend = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!selected || sending) return;
    const text = draft.trim();
    if (!text) {
      setFormError('Type a message first.');
      return;
    }
    if (text.length > MESSAGE_TEXT_MAX) {
      setFormError(`Messages can be at most ${MESSAGE_TEXT_MAX} characters.`);
      return;
    }
    const contactId = selected.id;
    const base = saveRef.current;
    const day = base.clock.day;
    const slot = base.clock.slot;
    const id = createPhoneMessageId(
      getThreadMessages(base, contactId).map((message) => message.id),
      day,
      slot,
    );
    const withPlayer = clearPendingUnanswered(
      appendPhoneMessage(base, contactId, {
        id,
        from: 'player',
        text,
        day,
        slot,
        replyState: 'pending',
      }),
      contactId,
    );
    setDraft('');
    setFormError(null);
    setSending(true);
    const saved = await persist(withPlayer);
    if (!saved) {
      if (mountedRef.current) {
        setSending(false);
        setDraft(text);
        setFormError('Could not save that message. Try again.');
      }
      return;
    }
    await runReply(contactId, withPlayer, id);
  };

  const retryMessage = async (contactId: string, message: PhoneMessage): Promise<void> => {
    if (sending) return;
    const base = saveRef.current;
    const updated = updatePhoneMessage(base, contactId, message.id, {
      replyState: 'pending',
      replyError: undefined,
    });
    if (updated === base) return;
    setFormError(null);
    setSending(true);
    const saved = await persist(updated);
    if (!saved) {
      if (mountedRef.current) {
        setSending(false);
        setFormError('Could not retry that message. Try again.');
      }
      return;
    }
    await runReply(contactId, updated, message.id);
  };

  if (selected) {
    const name = resolveCityTag(selected.member.name.trim() || selected.id, cityName);
    const messages = getThreadMessages(save, selected.id);
    const isInviteAccepted = (invite: IncomingMessageInvite): boolean =>
      (save.snapshot.protagonist.calendar ?? []).some(
        (entry) =>
          entry.kind === 'once' &&
          entry.date === invite.date &&
          entry.time === invite.time &&
          entry.title.trim().toLowerCase() === invite.title.trim().toLowerCase(),
      );

    const handleAcceptInvite = async (invite: IncomingMessageInvite): Promise<void> => {
      const updated = acceptInviteToCalendar(saveRef.current, selected.id, invite);
      await persist(updated);
    };

    const backToList = (): void => {
      setSelectedId(null);
      onClearTarget?.();
    };
    return (
      <div className={styles.appScreen}>
        <div className={styles.profileEditHead}>
          <button type="button" className={styles.ghost} onClick={backToList}>
            <span aria-hidden="true">←</span> Back
          </button>
          <h4>{name}</h4>
        </div>
        {messages.length === 0 ? (
          <div className={`${styles.appCard} ${styles.appCardPad} ${styles.contactCard}`}>
            <p className={styles.contactValue}>No messages yet — say hi to {name}.</p>
          </div>
        ) : (
          <div
            ref={chatLogRef}
            className={styles.chatLog}
            role="log"
            aria-label={`Conversation with ${name}`}
          >
            {messages.map((message) => {
              const fromPlayer = message.from === 'player';
              const failed = fromPlayer && message.replyState === 'failed';
              return (
                <div
                  key={message.id}
                  className={`${styles.chatRow} ${
                    fromPlayer ? styles.chatRowPlayer : styles.chatRowContact
                  }`}
                >
                  <div
                    className={`${styles.chatBubble} ${
                      fromPlayer ? styles.chatBubblePlayer : styles.chatBubbleContact
                    }`}
                  >
                    <p className={styles.chatText}>{resolveCityTag(message.text, cityName)}</p>
                    {!fromPlayer && message.invite && (() => {
                      const inv = message.invite;
                      const accepted = isInviteAccepted(inv);
                      return (
                        <div style={{ marginTop: 6, fontSize: 12, opacity: 0.92 }}>
                          <div>
                            <strong>{resolveCityTag(inv.title, cityName)}</strong> · {inv.date}{' '}
                            {TIME_OF_DAY_LABELS[inv.time]}
                          </div>
                          {accepted ? (
                            <span style={{ fontSize: 11, opacity: 0.75 }}>Added to calendar</span>
                          ) : (
                            <button
                              type="button"
                              className={styles.contactMessageLink}
                              onClick={() => void handleAcceptInvite(inv)}
                            >
                              Accept invite
                            </button>
                          )}
                        </div>
                      );
                    })()}
                    {failed && (
                      <div className={styles.chatError} role="alert">
                        <span>{message.replyError || 'Could not get a reply.'}</span>
                        <button
                          type="button"
                          className={styles.contactMessageLink}
                          disabled={sending}
                          onClick={() => void retryMessage(selected.id, message)}
                        >
                          Retry
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {sending && (
          <div className={styles.chatTyping} role="status">
            {name} is typing…
          </div>
        )}
        {formError && !sending && (
          <p className={styles.profileFieldError} role="alert">
            {formError}
          </p>
        )}
        <form className={styles.chatComposer} onSubmit={(event) => void handleSend(event)}>
          <input
            className={styles.chatInput}
            type="text"
            aria-label={`Message ${name}`}
            placeholder={sending ? 'Waiting for a reply…' : `Text ${name}…`}
            value={draft}
            maxLength={MESSAGE_TEXT_MAX}
            disabled={sending}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setDraft(event.target.value)}
          />
          <button type="submit" className={styles.profileSave} disabled={sending || !draft.trim()}>
            Send
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className={styles.appScreen}>
      <ul className={styles.contactList} aria-label="Message threads">
        {knownContacts.length === 0 ? (
          <li className={styles.contactListEmpty}>
            <div className={styles.rTitle}>No messages yet</div>
            <div className={styles.rSub}>Texts with people you meet will appear here.</div>
          </li>
        ) : (
          knownContacts.map(({ id, member }) => {
            const name = resolveCityTag(member.name.trim() || id, cityName);
            const thread = getThreadMessages(save, id);
            const last = thread[thread.length - 1];
            const preview = last
              ? `${last.from === 'player' ? 'You: ' : ''}${resolveCityTag(last.text, cityName)}`
              : 'No messages yet';
            return (
              <li key={id} className={styles.contactListItem}>
                <button
                  type="button"
                  className={styles.contactListRow}
                  aria-label={`Open message thread with ${name}`}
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
                    <span className={styles.rSub}>{preview}</span>
                  </span>
                  <span className={styles.rSide}>
                    <span className={styles.calBadge} data-variant="meeting">
                      Text
                    </span>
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
