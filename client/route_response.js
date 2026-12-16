function unwrapRouteResponse(response) {
  if (response?.status !== 'success') return false
  return response.data
}

export { unwrapRouteResponse }
