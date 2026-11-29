const MAX_MESSAGE = 280;

/** Feed messages are stored in a varchar(280) column - clip (with an ellipsis) instead of failing the transaction. */
export function clip(message: string, max = MAX_MESSAGE): string {
  return message.length <= max ? message : `${message.slice(0, max - 1)}…`;
}

/** Human readable feed lines for each feed item type. */
export const feedMessages = {
  created: (name: string, title: string): string => clip(`${name} created the challenge "${title}"`),
  joined: (name: string): string => clip(`${name} joined the challenge`),
  left: (name: string): string => clip(`${name} left the challenge`),
  invited: (inviter: string, invitee: string): string => clip(`${inviter} invited ${invitee}`),
  checkedIn: (name: string, activityName: string): string => clip(`${name} checked in: ${activityName}`),
};
