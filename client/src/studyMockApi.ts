// Loaded only after the user explicitly opens ?demo=2 (the user-study dataset).
import { createMockGet } from './mockApi'
import { STUDY_DATA } from './studyMockProfiles'

export const mockGet = createMockGet(STUDY_DATA)
