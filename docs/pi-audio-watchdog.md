# Audio watchdog for the Raspberry Pi

The app plays its announcements through SoX (`play`), started by the web server (`php/audio/announceScoreWAV.php`). If the Pi's audio subsystem hangs or loses the sound device, the sound stays away until the next reboot. The audio watchdog detects this and repairs it automatically.

It is for the classic install on the Pi (Apache and PHP running directly on the Pi). The Docker setup in [raspberry-pi-docker.md](./raspberry-pi-docker.md) does not play sound yet.

## How it works

A systemd timer starts `audio-watchdog.sh` every minute. The script plays a **silent** test sound the same way the app does (`play` as the user `www-data`). While the app itself is playing, the device is busy; that counts as healthy.

| Check result | Action |
|--------------|--------|
| Test sound works | Nothing |
| Fails once | Waits for the next check (avoids false alarms) |
| Fails 2 checks in a row | **Step 1:** restart PulseAudio / PipeWire and restore the ALSA mixer |
| Still failing at the next check | **Step 2:** reload the sound kernel modules (`snd_usb_audio`, `snd_bcm2835`) and restart the sound servers |
| Still failing at the next check | **Step 3:** reboot the Pi, only if `ALLOW_REBOOT=yes` (at most once every 6 hours, never in the first 5 minutes after boot) |

If the sound stays down, the steps repeat every 15 minutes. Everything is written to the system log.

## Install on the Pi

Copy the folder `scripts/pi` to the Pi and run the installer (needs SoX, which the app needs anyway):

```bash
scp -r scripts/pi <user>@<pi>:~/audio-watchdog
ssh <user>@<pi>
cd ~/audio-watchdog
sudo ./install-audio-watchdog.sh
```

Check that it runs:

```bash
systemctl status audio-watchdog.timer
sudo systemctl start audio-watchdog.service    # run one check now
journalctl -u audio-watchdog -n 20
```

Remove it again with `sudo ./install-audio-watchdog.sh --uninstall`.

## Settings

`/etc/default/audio-watchdog` (created on install, kept on update):

| Setting | Default | Meaning |
|---------|---------|---------|
| `PLAY_USER` | `www-data` | User that plays the sounds |
| `ALLOW_REBOOT` | `no` | Set to `yes` to let the watchdog reboot the Pi as the last step. Since a reboot fixes your audio, this is the safety net |
| `SND_MODULES` | `snd_usb_audio snd_bcm2835` | Kernel modules reloaded in step 2. Add the module of your sound card if it is a different one (`lsmod \| grep snd`) |
| `FAIL_THRESHOLD` | `2` | Failed checks in a row before the first repair |

Apply changes with `sudo systemctl restart audio-watchdog.timer`.

## Test it

Dry run (only prints what it would do, changes nothing), forcing a failure with a wrong user:

```bash
sudo DRY_RUN=yes PLAY_USER=nobody FAIL_THRESHOLD=1 /usr/local/sbin/audio-watchdog.sh
```

To see the real effect, unplug a USB sound card for two minutes (or stop PulseAudio / PipeWire) and watch `journalctl -u audio-watchdog -f`.

## Notes

- If it never recovers, the log shows the exact error of the test sound (for example `cannot find card '0'`). Please send that line, it tells which part of the audio stack fails.
- The watchdog repairs sound that stops working; it cannot help if the volume is muted or the speakers are off.
