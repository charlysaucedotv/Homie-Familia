export interface User {
  id: number; name: string; username: string; color: string; familyId: number | null; sharing: boolean
  // Sólo en tu propia cuenta:
  email?: string | null; twoFactor?: boolean; hasDeviceKey?: boolean; backupCodesLeft?: number; mailEnabled?: boolean; termsAccepted?: boolean
}
export interface Location { lat: number; lon: number; acc: number | null; speed: number | null; battery: number | null; source: string; ts: number }
export interface Member extends User { location: Location | null; inPlaces: number[]; status: MemberStatus | null; journey: Journey | null }
export interface Place { id: number; name: string; lat: number; lon: number; radius: number }
export interface FamilyEvent { id: number; userId: number | null; type: string; placeId: number | null; message: string; ts: number }
export interface FamilyState { family: { id: number; name: string; inviteCode: string; speedLimit: number; stopAlertMinutes: number; ownerId: number | null }; members: Member[]; places: Place[]; events: FamilyEvent[]; schedules: Schedule[] }
export interface MemberStatus { kind: 'place' | 'moving' | 'stopped'; since: number; placeName?: string; speedKmh?: number | null }
export interface StayItem { type: 'stay'; start: number; end: number; ongoing: boolean; startedBefore?: boolean; lat: number; lon: number; placeId: number | null; placeName: string | null }
export interface TripItem { type: 'trip'; start: number; end: number; ongoing: boolean; startedBefore?: boolean; distanceM: number; maxKmh: number; points: [number, number][] }
export type TimelineItem = StayItem | TripItem
export interface Timeline { items: TimelineItem[]; points: [number, number][]; paused?: boolean }
export interface Journey { id: number; placeId: number | null; destName: string; destLat: number; destLon: number; startTs: number; eta: number; liveEta: number | null; remainingM: number | null; overdue: boolean }
export interface Schedule { id: number; userId: number; placeId: number; time: string; days: number[]; createdBy: number | null }
export interface ShareLink { token: string; expiresAt: number; createdAt: number }
