/** The microphone, as blocks of samples sent to a port as `MicrophoneBlock`s (../clockMatch.ts; docs/play-along.md). */
import captureUrl from './capture.worklet.js?url&no-inline';

/** What to tell someone when it cannot be opened. */
function reason(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'This page may not use the microphone. Allow it in the browser’s site settings, then press Play again.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone was found.';
  if (name === 'NotReadableError' || name === 'AbortError') return 'The microphone could not be opened. Another app may be using it.';
  return `The microphone could not be opened: ${error instanceof Error ? error.message : String(error)}`;
}

export class Microphone {
  private constructor(private readonly context: AudioContext, private readonly stream: MediaStream,
    /** Seconds between a sound reaching it and the page getting it, as far as the browser says. */
    readonly latency: number,
    /** The browser is taking out what the speakers play, though it was asked not to. */
    readonly cancelsEcho: boolean) {}
  get sampleRate() { return this.context.sampleRate; }

  /** From a user gesture. Blocks start going to `port` at once; `onLost`: it was unplugged, or access was taken back. */
  static async open(port: MessagePort, onLost: () => void): Promise<Microphone> {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser does not let a page use the microphone here.');
    let stream: MediaStream;
    // Each of these is made for speech, and changes or removes the sound of an instrument.
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
    catch (error) { throw new Error(reason(error)); }
    const context = new AudioContext({ latencyHint: 'interactive' });
    try {
      await context.audioWorklet.addModule(captureUrl);
      const track = stream.getAudioTracks()[0]!, settings: MediaTrackSettings & { latency?: number } = track.getSettings();
      const capture = new AudioWorkletNode(context, 'mnx-capture', { numberOfInputs: 1, numberOfOutputs: 1 });
      capture.port.postMessage(port, [port]);
      // Its output is silence; a node that leads nowhere may not be run at all.
      context.createMediaStreamSource(stream).connect(capture).connect(context.destination);
      track.addEventListener('ended', onLost);
      if (context.state !== 'running') await context.resume();
      return new Microphone(context, stream, Math.min(0.3, Math.max(0, settings.latency ?? 0)), settings.echoCancellation === true);
    } catch (error) {
      for (const track of stream.getTracks()) track.stop();
      void context.close().catch(() => {});
      throw new Error(reason(error));
    }
  }
  close() {
    for (const track of this.stream.getTracks()) track.stop();
    void this.context.close().catch(() => {});
  }
}
