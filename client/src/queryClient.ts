import { QueryClient } from '@tanstack/react-query'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      staleTime: 30_000,
      // Keep data only while a picker, history page, or selected trace uses it.
      // A removed profile releases its full samples instead of accumulating an archive.
      gcTime: 0,
      refetchOnWindowFocus: false,
    },
  },
})
