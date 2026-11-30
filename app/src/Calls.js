// A group's voice or video call: each phone connects straight to each other one in the call (fine for a few people),
// the group server passing on the details the connections need. Of each pair, the one with the smaller id calls the
// other, so both never call at once.
'use strict';

// public servers that tell a phone its address on the internet (with no relay: phones behind some networks may not
// reach each other)
const ICE = [{urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302']}];

class Calls {
  // send(to, data): passes details to another person; onChange(): what is shown changed
  constructor({send, onChange = () => null, iceServers = ICE, mediaDevices = (typeof navigator !== 'undefined' ? navigator.mediaDevices : null)}) {
    this.send = send;
    this.onChange = onChange;
    this.iceServers = iceServers;
    this.mediaDevices = mediaDevices;
    this.me = null;
    this.kind = null;
    this.local = null;
    // person id -> {pc, stream, waiting: [candidates]}
    this.peers = new Map();
    this.muted = false;
    this.cameraOff = false;
  }

  // Whether we are in a call
  get on() {
    return !!this.local;
  }

  // Gets the microphone (and camera, for video) ready; me: our id in the group
  async start(me, kind) {
    if (this.local) return;
    if (!this.mediaDevices || !this.mediaDevices.getUserMedia) throw new Error('this browser can\'t make calls');
    this.me = me;
    this.kind = kind === 'video' ? 'video' : 'audio';
    this.local = await this.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true},
      video: this.kind === 'video' ? {facingMode: 'user', width: {ideal: 640}, height: {ideal: 480}} : false});
    this.muted = false;
    this.cameraOff = false;
    this.onChange();
  }

  // The people in the call changed: connects to those new to us, drops those gone
  people(ids) {
    if (!this.local) return;
    for (const id of ids) {
      if (id === this.me || this.peers.has(id)) continue;
      const peer = this._peer(id);
      if (this.me < id) this._offer(id, peer);
    }
    for (const id of [...this.peers.keys()]) if (!ids.includes(id)) this._drop(id);
    this.onChange();
  }

  // Details from another phone: its offer, its answer or a way to reach it
  async signal(from, data) {
    if (!this.local || !data) return;
    const peer = this.peers.get(from) || this._peer(from);
    try {
      if (data.sdp) {
        await peer.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        if (data.sdp.type === 'offer') {
          await peer.pc.setLocalDescription(await peer.pc.createAnswer());
          this.send(from, {sdp: peer.pc.localDescription});
        }
        for (const candidate of peer.waiting.splice(0)) await peer.pc.addIceCandidate(candidate);
      } else if (data.candidate) {
        if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(data.candidate);
        else peer.waiting.push(data.candidate);
      }
    } catch (error) {
      void 0;
    }
  }

  // The microphone off or on again
  mute(on = !this.muted) {
    this.muted = on;
    if (this.local) for (const track of this.local.getAudioTracks()) track.enabled = !on;
    this.onChange();
  }

  // The camera off or on again
  camera(off = !this.cameraOff) {
    this.cameraOff = off;
    if (this.local) for (const track of this.local.getVideoTracks()) track.enabled = !off;
    this.onChange();
  }

  // Leaves the call: every connection closed, the microphone and camera let go
  stop() {
    for (const id of [...this.peers.keys()]) this._drop(id);
    if (this.local) for (const track of this.local.getTracks()) track.stop();
    this.local = null;
    this.kind = null;
    this.onChange();
  }

  // The others' sound and pictures: [{id, stream}]
  streams() {
    return [...this.peers.entries()].filter(([, peer]) => peer.stream).map(([id, peer]) => ({id, stream: peer.stream, state: peer.pc.connectionState}));
  }

  _peer(id) {
    const pc = new RTCPeerConnection({iceServers: this.iceServers});
    const peer = {pc, stream: null, waiting: []};
    this.peers.set(id, peer);
    for (const track of this.local.getTracks()) pc.addTrack(track, this.local);
    pc.onicecandidate = (e) => {
      if (e.candidate) this.send(id, {candidate: e.candidate});
    };
    pc.ontrack = (e) => {
      peer.stream = e.streams[0] || peer.stream;
      this.onChange();
    };
    pc.onconnectionstatechange = () => this.onChange();
    return peer;
  }

  async _offer(id, peer) {
    try {
      await peer.pc.setLocalDescription(await peer.pc.createOffer());
      this.send(id, {sdp: peer.pc.localDescription});
    } catch (error) {
      void 0;
    }
  }

  _drop(id) {
    const peer = this.peers.get(id);
    if (!peer) return;
    peer.pc.close();
    this.peers.delete(id);
  }
}

module.exports = Calls;
