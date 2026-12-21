targetScope = 'subscription'

param resourceGroupName string
param location string
param registryName string

resource resourceGroup 'Microsoft.Resources/resourceGroups@2024-03-01' = {
  name: resourceGroupName
  location: location
  tags: {
    workload: 'ignite-notes-genui'
  }
}

module registry 'registry.bicep' = {
  scope: resourceGroup
  params: {
    registryName: registryName
    location: location
  }
}
