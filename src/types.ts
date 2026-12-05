export interface User { id: number; name: string; username: string; color: string; familyId: number | null; sharing: boolean }
export interface Location { lat: number; lon: number; acc: number | null; speed: number | null; battery: number | null; source: string; ts: number }
export interface Member extends User { location: Location | null; inPlaces: number[] }
export interface Place { id: number; name: string; lat: number; lon: number; radius: number }
export interface FamilyEvent { id: number; userId: number | null; type: string; placeId: number | null; message: string; ts: number }
export interface FamilyState { family: { id: number; name: string; inviteCode: string; speedLimit: number }; members: Member[]; places: Place[]; events: FamilyEvent[] }
