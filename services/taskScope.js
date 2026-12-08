export function taskScope(user) {
  return user.role === 'admin' ? {} : { ownerId: user.id };
}
