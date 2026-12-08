# XScroll 0.1 beta checks

The automated tests use fixtures and mocked requests. They do not interact with an X account. The unsigned package is for local Firefox testing.

- [ ] With an X account signed in, open a video from the feed and confirm playback starts on the selected clip. Advance to a recommendation, then go backward. Check recommendations beyond the first batch and graceful failure when X’s recommendation adapter is unavailable.
- [ ] Check left and right edge clicks with arrows visible and after fade. Check **A**, **D**, vertical wheel and touch swipe where available. Scrolling an expanded caption must not advance.
- [ ] Verify next-clip auto-advance, the loading state on a slow connection, and looping. Refresh the page and verify duplicates are filtered from the new recommendations while an explicitly clicked clip can still open.
- [ ] Verify single-click play/pause, double-click Like without Unlike, Like/Unlike from the button and double-tap **S**, and no action from a hold, triple-tap, or cancelled gesture. Verify the exact post state on X for starting and fetched clips.
- [ ] Verify that **F** and the button toggle fullscreen, playback controls fade and return, and exiting fullscreen restores the card. Check backdrop dismissal and that the original video element returns to the page.
- [ ] Verify captions, hashtags, attribution, Follow/Following and follow/unfollow in place. Ensure Open post on X and attribution links point at their respective posts.
- [ ] Assign the Timeline Slideshow command. Test videos and optionally images, including the image interval, ordering, and continuing beyond the initial material.
