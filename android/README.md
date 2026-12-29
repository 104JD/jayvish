# Jayvis 4U Android — v1.2.2

Install the signed APK from the latest GitHub release directly over v1.2.1. The package name and signing certificate are unchanged, so existing settings and reminders are preserved.

## Spoken reminder lecture links

The daily calendar event description starts with [jayvis-day] on its own line. Add one reminder per line as HH:mm | spoken text.

To add a **Play lecture** button to a reminder notification, append a full http:// or https:// URL to the end of that same reminder line:

```text
[jayvis-day]
06:00 | Good morning. Time to wake up.
07:10 | Time to leave. Your lecture is ready. https://www.youtube.com/watch?v=VIDEO_ID
```

Replace VIDEO_ID with the actual video ID, or use another full web URL. Short YouTube links (https://youtu.be/VIDEO_ID) also work.

Reminder JSON objects stored by the app also support an optional `url` field:

```json
{"id":"lecture-1","time":"07:10","text":"Time to leave. Your lecture is ready.","url":"https://www.youtube.com/watch?v=VIDEO_ID"}
```

Custom reminder JSON objects in the app accept the same optional field. A valid explicit `url` takes priority over a URL in the text. For calendar entries, adding the URL to the text is the simplest option because calendar sync preserves it automatically.

The button opens the link with Android's ACTION_VIEW, allowing YouTube or the default browser to open it. A dismissible lecture notification remains after the reminder finishes speaking. Links are omitted from the spoken reminder. Existing reminders without links work as before.

## Reminder volume

Before each spoken reminder, the app saves the volume of its audio stream (alarm or media) and sets that stream to maximum. It restores the previous volume when speaking ends or the service stops. If Android denies the change, the reminder still speaks.

## Building

The signed APK includes the offline speech model. For a local build, extract `vosk-model-small-en-in-0.4.zip` into `app/src/main/assets/model-en-in/`, preserving the `files.list` used by the app, or copy that assets directory from an existing checkout/APK.
