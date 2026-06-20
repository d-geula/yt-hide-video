# YouTube Subscription Quick Hide

A tiny Chrome extension that adds a one-click hide button to video cards on `youtube.com/feed/subscriptions`.

## Install locally

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select the extension folder you downloaded or cloned.
5. Refresh your YouTube subscriptions page.

Click the crossed-eye button to the left of the three-dot menu on any video in the sub feed. The extension opens said menu and clicks **Hide**, so it should behave like the built-in YouTube action.

## Options

Open the extension's options page from `chrome://extensions` to toggle whether paid-promotion chips are hidden from thumbnail previews. This is enabled by default.

## Notes

- This only runs on YouTube pages and only adds buttons on `/feed/subscriptions`.
- If YouTube changes the menu labels or card structure, the button will turn red instead of hiding the card.
