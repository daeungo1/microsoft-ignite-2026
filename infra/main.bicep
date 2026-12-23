@description('Short globally unique name prefix; use lowercase letters, digits and hyphens.')
@minLength(4)
@maxLength(21)
param appName string

param registryName string

@description('Image repository and immutable tag previously built in the registry, e.g. ignite-genui:commit-sha.')
param imageTag string

param location string = resourceGroup().location
param foundryLocation string = location
param pagesOrigin string = ''

type modelDeployment = {
  name: 'gpt-6.3-astra' | 'gpt-6.2-sol' | 'gpt-6.1-luna' | 'gpt-6.1-terra' | 'gpt-6-luna'
  version: string
  sku: 'GlobalStandard' | 'DataZoneStandard' | 'Standard'
  capacity: int
}

@description('Include only directly deployable model/version/SKU pairs verified for this subscription.')
@minLength(1)
@maxLength(2)
param modelDeployments modelDeployment[]

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = {
  name: registryName
}

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${appName}-identity'
  location: location
}

resource registryPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registry.id, identity.id, 'acr-pull')
  scope: registry
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '7f951dda-4ed3-4680-a7ca-43fe172d538d')
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

var foundryName = '${appName}-${uniqueString(resourceGroup().id)}'
resource foundry 'Microsoft.CognitiveServices/accounts@2024-10-01' = {
  name: foundryName
  location: foundryLocation
  kind: 'OpenAI'
  sku: {
    name: 'S0'
  }
  properties: {
    customSubDomainName: foundryName
    disableLocalAuth: true
    publicNetworkAccess: 'Enabled'
  }
}

resource foundryUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(foundry.id, identity.id, 'openai-user')
  scope: foundry
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '5e0bd9bd-7b93-4f28-af87-19fc36ad61bd')
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

@batchSize(1)
resource deployments 'Microsoft.CognitiveServices/accounts/deployments@2024-10-01' = [for model in modelDeployments: {
  parent: foundry
  name: model.name
  sku: {
    name: model.sku
    capacity: model.capacity
  }
  properties: {
    model: {
      format: 'OpenAI'
      name: model.name
      version: model.version
    }
    versionUpgradeOption: 'NoAutoUpgrade'
  }
}]

resource environment 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: '${appName}-env'
  location: location
  properties: {}
}

resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: appName
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    environmentId: environment.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        allowInsecure: false
        targetPort: 8080
        transport: 'auto'
      }
      registries: [
        {
          server: registry.properties.loginServer
          identity: identity.id
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'genui'
          image: '${registry.properties.loginServer}/${imageTag}'
          env: [
            {
              name: 'AZURE_CLIENT_ID'
              value: identity.properties.clientId
            }
            {
              name: 'FOUNDRY_ENDPOINT'
              value: 'https://${foundry.name}.openai.azure.com'
            }
            {
              name: 'FOUNDRY_MODELS'
              value: join(map(modelDeployments, model => model.name), ',')
            }
            {
              name: 'PAGES_ORIGIN'
              value: pagesOrigin
            }
          ]
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          probes: [
            for probe in ['Startup', 'Readiness', 'Liveness']: {
              type: probe
              httpGet: {
                path: '/healthz'
                port: 8080
              }
            }
          ]
        }
      ]
      scale: {
        minReplicas: 1
        maxReplicas: 1
      }
    }
  }
  dependsOn: [
    deployments
    registryPull
    foundryUser
  ]
}

output appUrl string = 'https://${app.properties.configuration.ingress.fqdn}'
